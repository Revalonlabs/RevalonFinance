// Package signer implements EIP-712 typed-data signing for Revalon quotes.
//
// The on-chain RelayLoanManager uses the OZ EIP712 helper with:
//
//   domain   = ("RevalonLoanManager", "1", chainId, loanManagerAddress)
//   typehash = keccak256("Quote(address borrower,uint256 principal,uint256 fee,uint256 debtAtMaturity,uint64 maturityTs,uint64 expiresAt,bytes32 collateralHash,uint64 policyVersion,bytes32 nonce,address settlementAsset)")
//
// This file recreates the same digest off-chain so the policy signer (or AWS
// KMS in production) can produce a signature accepted by the contract.
package signer

import (
	"crypto/ecdsa"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

const (
	domainName    = "RevalonLoanManager"
	domainVersion = "1"
)

var (
	eip712DomainTypehash = crypto.Keccak256Hash(
		[]byte("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
	)
	quoteTypehash = crypto.Keccak256Hash([]byte(
		"Quote(address borrower,uint256 principal,uint256 fee,uint256 debtAtMaturity,uint64 maturityTs,uint64 expiresAt,bytes32 collateralHash,uint64 policyVersion,bytes32 nonce,address settlementAsset)",
	))
)

// Quote mirrors the Solidity struct.
type Quote struct {
	Borrower         common.Address
	Principal        *big.Int
	Fee              *big.Int
	DebtAtMaturity   *big.Int
	MaturityTs       uint64
	ExpiresAt        uint64
	CollateralHash   [32]byte
	PolicyVersion    uint64
	Nonce            [32]byte
	SettlementAsset  common.Address
}

// DomainSeparator computes the EIP-712 domain separator for a deployment.
func DomainSeparator(chainID *big.Int, loanManager common.Address) [32]byte {
	nameHash := crypto.Keccak256([]byte(domainName))
	versionHash := crypto.Keccak256([]byte(domainVersion))

	chainIDBytes := common.LeftPadBytes(chainID.Bytes(), 32)
	verifyingBytes := common.LeftPadBytes(loanManager.Bytes(), 32)

	packed := append([]byte{}, eip712DomainTypehash[:]...)
	packed = append(packed, nameHash...)
	packed = append(packed, versionHash...)
	packed = append(packed, chainIDBytes...)
	packed = append(packed, verifyingBytes...)
	var out [32]byte
	copy(out[:], crypto.Keccak256(packed))
	return out
}

// StructHash computes the keccak256 of the typed-data struct (no domain).
func StructHash(q Quote) [32]byte {
	encode := func(values ...[]byte) []byte {
		var out []byte
		for _, v := range values {
			out = append(out, v...)
		}
		return out
	}

	uint256 := func(b *big.Int) []byte {
		if b == nil {
			b = new(big.Int)
		}
		return common.LeftPadBytes(b.Bytes(), 32)
	}
	uint64Pad := func(u uint64) []byte {
		return common.LeftPadBytes(new(big.Int).SetUint64(u).Bytes(), 32)
	}
	addressPad := func(a common.Address) []byte {
		return common.LeftPadBytes(a.Bytes(), 32)
	}

	body := encode(
		quoteTypehash[:],
		addressPad(q.Borrower),
		uint256(q.Principal),
		uint256(q.Fee),
		uint256(q.DebtAtMaturity),
		uint64Pad(q.MaturityTs),
		uint64Pad(q.ExpiresAt),
		q.CollateralHash[:],
		uint64Pad(q.PolicyVersion),
		q.Nonce[:],
		addressPad(q.SettlementAsset),
	)
	var out [32]byte
	copy(out[:], crypto.Keccak256(body))
	return out
}

// Digest returns keccak256("\x19\x01" || domainSeparator || structHash) — the
// 32-byte message that gets signed by the policy signer / KMS.
func Digest(domain [32]byte, q Quote) [32]byte {
	sh := StructHash(q)
	body := append([]byte{0x19, 0x01}, domain[:]...)
	body = append(body, sh[:]...)
	var out [32]byte
	copy(out[:], crypto.Keccak256(body))
	return out
}

// SignerKey is the local interface implemented by both the dev hot key and the
// production AWS KMS signer.
type SignerKey interface {
	// Sign returns a 65-byte (r||s||v) Ethereum signature for the given digest.
	Sign(digest [32]byte) ([]byte, error)
	// Address returns the on-chain signer address (matches PolicyRegistry.policySigner).
	Address() common.Address
}

// LocalKey is a dev-only signer that holds the private key in memory. Production
// uses the KMS-backed implementation.
type LocalKey struct {
	priv *ecdsa.PrivateKey
}

// NewLocalKey constructs a LocalKey from a hex private key.
func NewLocalKey(hexKey string) (*LocalKey, error) {
	hexKey = strings.TrimPrefix(strings.TrimSpace(hexKey), "0x")
	if len(hexKey) == 0 {
		return nil, errors.New("signer: empty hex key")
	}
	priv, err := crypto.HexToECDSA(hexKey)
	if err != nil {
		return nil, fmt.Errorf("signer: %w", err)
	}
	return &LocalKey{priv: priv}, nil
}

func (k *LocalKey) Sign(digest [32]byte) ([]byte, error) {
	sig, err := crypto.Sign(digest[:], k.priv)
	if err != nil {
		return nil, err
	}
	// crypto.Sign returns v as 0/1; Ethereum convention is 27/28.
	if sig[64] < 27 {
		sig[64] += 27
	}
	return sig, nil
}

func (k *LocalKey) Address() common.Address {
	return crypto.PubkeyToAddress(k.priv.PublicKey)
}

// RecoverSigner recovers the signer address for a digest+sig. Used by tests.
func RecoverSigner(digest [32]byte, sig []byte) (common.Address, error) {
	if len(sig) != 65 {
		return common.Address{}, errors.New("signer: bad sig length")
	}
	cp := append([]byte{}, sig...)
	if cp[64] >= 27 {
		cp[64] -= 27
	}
	pub, err := crypto.SigToPub(digest[:], cp)
	if err != nil {
		return common.Address{}, err
	}
	return crypto.PubkeyToAddress(*pub), nil
}
