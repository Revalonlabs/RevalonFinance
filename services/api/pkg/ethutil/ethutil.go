// Package ethutil contains EVM helpers: address normalisation, EIP-712 helpers,
// CTF token-id derivation, and common abi.encode patterns.
package ethutil

import (
	"encoding/hex"
	"errors"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
)

// NormaliseAddress lowercases and validates an Ethereum address.
func NormaliseAddress(s string) (string, error) {
	s = strings.TrimSpace(s)
	if !common.IsHexAddress(s) {
		return "", errors.New("ethutil: invalid address")
	}
	return strings.ToLower(common.HexToAddress(s).Hex()), nil
}

// MustNormalise panics on invalid address. Use with constants only.
func MustNormalise(s string) string {
	out, err := NormaliseAddress(s)
	if err != nil {
		panic(err)
	}
	return out
}

// HexBytes32 parses a 0x-prefixed 32-byte hex string into a [32]byte.
func HexBytes32(s string) ([32]byte, error) {
	var out [32]byte
	clean := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(s)), "0x")
	if len(clean) != 64 {
		return out, errors.New("ethutil: bytes32 must be 64 hex chars")
	}
	b, err := hex.DecodeString(clean)
	if err != nil {
		return out, err
	}
	copy(out[:], b)
	return out, nil
}

// Bytes32ToHex returns a 0x-prefixed lowercase hex string.
func Bytes32ToHex(b [32]byte) string {
	return "0x" + hex.EncodeToString(b[:])
}

// ComputeCTFTokenID — uint256(keccak256(conditionId, indexSet)).
//
// This matches the simplified scheme used by MockCTF and the system design §12.2
// for binary markets. (Real Gnosis CTF uses the parent collection, but the result
// is deterministic from on-chain reads either way; we re-derive for verification.)
func ComputeCTFTokenID(conditionID [32]byte, indexSet uint8) *big.Int {
	idx := big.NewInt(int64(indexSet))
	idxBytes := common.LeftPadBytes(idx.Bytes(), 32)
	h := crypto.Keccak256(conditionID[:], idxBytes)
	return new(big.Int).SetBytes(h)
}

// HashCollateralBundle computes keccak256(packed(tokenId, amount)*) — matches
// RelayLoanManager._hashBundle. The bundle order MUST match the order passed to
// openLoan.
type Leg struct {
	TokenID *big.Int
	Amount  *big.Int
}

func HashCollateralBundle(legs []Leg) [32]byte {
	var packed []byte
	for _, l := range legs {
		packed = append(packed, common.LeftPadBytes(l.TokenID.Bytes(), 32)...)
		packed = append(packed, common.LeftPadBytes(l.Amount.Bytes(), 32)...)
	}
	var out [32]byte
	if len(packed) == 0 {
		copy(out[:], crypto.Keccak256(nil))
		return out
	}
	copy(out[:], crypto.Keccak256(packed))
	return out
}
