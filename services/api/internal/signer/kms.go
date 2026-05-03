package signer

import (
	"context"
	"crypto/ecdsa"
	"encoding/asn1"
	"errors"
	"fmt"
	"math/big"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/kms"
	"github.com/aws/aws-sdk-go-v2/service/kms/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/crypto/secp256k1"
)

// KMSKey signs quote digests using an AWS KMS asymmetric secp256k1 ECC key.
//
// The KMS key NEVER leaves AWS. We post the 32-byte digest, get a DER-encoded
// (r,s) back, and then convert to Ethereum (r||s||v) by recovering v.
type KMSKey struct {
	client *kms.Client
	keyID  string
	addr   common.Address
}

// NewKMSKey constructs a KMSKey by looking up the public key from KMS once
// (so the address is cached).
func NewKMSKey(ctx context.Context, region, keyID string) (*KMSKey, error) {
	awsCfg, err := config.LoadDefaultConfig(ctx, config.WithRegion(region))
	if err != nil {
		return nil, fmt.Errorf("kms: load aws config: %w", err)
	}
	client := kms.NewFromConfig(awsCfg)

	out, err := client.GetPublicKey(ctx, &kms.GetPublicKeyInput{KeyId: aws.String(keyID)})
	if err != nil {
		return nil, fmt.Errorf("kms: get public key: %w", err)
	}

	// SubjectPublicKeyInfo → uncompressed secp256k1 point → Ethereum address.
	type spki struct {
		Algo struct {
			Algorithm  asn1.ObjectIdentifier
			Parameters asn1.ObjectIdentifier
		}
		BitString asn1.BitString
	}
	var s spki
	if _, err := asn1.Unmarshal(out.PublicKey, &s); err != nil {
		return nil, fmt.Errorf("kms: parse spki: %w", err)
	}
	pubBytes := s.BitString.Bytes
	if len(pubBytes) < 65 || pubBytes[0] != 0x04 {
		return nil, fmt.Errorf("kms: unexpected pubkey format")
	}
	x := new(big.Int).SetBytes(pubBytes[1:33])
	y := new(big.Int).SetBytes(pubBytes[33:65])
	pub := &ecdsa.PublicKey{Curve: secp256k1.S256(), X: x, Y: y}
	addr := crypto.PubkeyToAddress(*pub)

	return &KMSKey{client: client, keyID: keyID, addr: addr}, nil
}

func (k *KMSKey) Address() common.Address { return k.addr }

// Sign asks KMS to sign the digest, normalises s, and computes v by recovery.
func (k *KMSKey) Sign(digest [32]byte) ([]byte, error) {
	out, err := k.client.Sign(context.TODO(), &kms.SignInput{
		KeyId:            aws.String(k.keyID),
		Message:          digest[:],
		MessageType:      types.MessageTypeDigest,
		SigningAlgorithm: types.SigningAlgorithmSpecEcdsaSha256,
	})
	if err != nil {
		return nil, fmt.Errorf("kms: sign: %w", err)
	}

	// Decode DER-encoded ECDSA signature.
	type ecsig struct {
		R, S *big.Int
	}
	var sig ecsig
	if _, err := asn1.Unmarshal(out.Signature, &sig); err != nil {
		return nil, fmt.Errorf("kms: decode sig: %w", err)
	}

	// Normalise s to lower-half (EIP-2 / OZ ECDSA strict mode).
	curveOrder := secp256k1.S256().Params().N
	half := new(big.Int).Rsh(curveOrder, 1)
	if sig.S.Cmp(half) > 0 {
		sig.S = new(big.Int).Sub(curveOrder, sig.S)
	}

	rBytes := common.LeftPadBytes(sig.R.Bytes(), 32)
	sBytes := common.LeftPadBytes(sig.S.Bytes(), 32)

	// Recover v ∈ {0,1} by trying both and matching the cached address.
	for _, v := range []byte{0, 1} {
		raw := make([]byte, 65)
		copy(raw[0:32], rBytes)
		copy(raw[32:64], sBytes)
		raw[64] = v
		pub, err := crypto.SigToPub(digest[:], raw)
		if err != nil {
			continue
		}
		if crypto.PubkeyToAddress(*pub) == k.addr {
			raw[64] = v + 27
			return raw, nil
		}
	}
	return nil, errors.New("kms: could not recover v")
}
