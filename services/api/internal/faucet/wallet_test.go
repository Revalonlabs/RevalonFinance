package faucet

import (
	"context"
	"errors"
	"math/big"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

// stubChainTxClient is a deterministic implementation of ChainTxClient that
// records every SendTransaction. Useful for asserting the wallet packs the
// right calldata + value.
type stubChainTxClient struct {
	chain   *big.Int
	nonce   uint64
	gas     *big.Int
	balance *big.Int
	sent    []*types.Transaction
	sendErr error
}

func (s *stubChainTxClient) ChainID(context.Context) (*big.Int, error) { return s.chain, nil }
func (s *stubChainTxClient) NonceAt(context.Context, common.Address, *big.Int) (uint64, error) {
	return s.nonce, nil
}
func (s *stubChainTxClient) PendingNonceAt(context.Context, common.Address) (uint64, error) {
	return s.nonce, nil
}
func (s *stubChainTxClient) SuggestGasPrice(context.Context) (*big.Int, error) { return s.gas, nil }
func (s *stubChainTxClient) BalanceAt(context.Context, common.Address, *big.Int) (*big.Int, error) {
	return s.balance, nil
}
func (s *stubChainTxClient) EstimateGas(context.Context, ethereum.CallMsg) (uint64, error) {
	return 100_000, nil
}
func (s *stubChainTxClient) SendTransaction(_ context.Context, tx *types.Transaction) error {
	if s.sendErr != nil {
		return s.sendErr
	}
	s.sent = append(s.sent, tx)
	s.nonce++
	return nil
}

func (s *stubChainTxClient) TransactionReceipt(_ context.Context, txHash common.Hash) (*types.Receipt, error) {
	for _, tx := range s.sent {
		if tx.Hash() == txHash {
			return &types.Receipt{
				Status:      types.ReceiptStatusSuccessful,
				TxHash:      txHash,
				BlockNumber: big.NewInt(1),
			}, nil
		}
	}
	return nil, errors.New("receipt not found")
}

// freshKey generates a throwaway ECDSA key for the test. We sign tx with it and
// recover the sender to verify the wallet plumbed the chain id correctly.
func freshKey(t *testing.T) string {
	t.Helper()
	k, err := crypto.GenerateKey()
	if err != nil {
		t.Fatalf("genkey: %v", err)
	}
	b := crypto.FromECDSA(k)
	return common.Bytes2Hex(b)
}

func TestNewWallet_RejectsEmptyKey(t *testing.T) {
	_, err := NewWallet(&stubChainTxClient{}, nil, "")
	if err == nil {
		t.Fatal("expected error on empty key")
	}
	if !strings.Contains(err.Error(), "empty private key") {
		t.Errorf("unexpected err: %v", err)
	}
}

func TestNewWallet_AcceptsHexWithOrWithoutPrefix(t *testing.T) {
	key := freshKey(t)
	rpc := &stubChainTxClient{chain: big.NewInt(80002), gas: big.NewInt(35e9), balance: big.NewInt(1e18)}
	if _, err := NewWallet(rpc, nil, key); err != nil {
		t.Errorf("plain hex: %v", err)
	}
	if _, err := NewWallet(rpc, nil, "0x"+key); err != nil {
		t.Errorf("0x prefix: %v", err)
	}
}

func TestSendNative_SignsWithChainID(t *testing.T) {
	key := freshKey(t)
	rpc := &stubChainTxClient{chain: big.NewInt(80002), gas: big.NewInt(35e9), balance: big.NewInt(1e18)}
	w, err := NewWallet(rpc, nil, key)
	if err != nil {
		t.Fatalf("NewWallet: %v", err)
	}

	to := common.HexToAddress("0x1111111111111111111111111111111111111111")
	if _, err := w.SendNative(context.Background(), to, big.NewInt(123)); err != nil {
		t.Fatalf("SendNative: %v", err)
	}
	if len(rpc.sent) != 1 {
		t.Fatalf("sent = %d, want 1", len(rpc.sent))
	}

	tx := rpc.sent[0]
	signer := types.NewEIP155Signer(big.NewInt(80002))
	from, err := types.Sender(signer, tx)
	if err != nil {
		t.Fatalf("recover sender: %v", err)
	}
	if from != w.Address() {
		t.Errorf("sender = %s, want %s", from.Hex(), w.Address().Hex())
	}
	if got := tx.Value().String(); got != "123" {
		t.Errorf("value = %s, want 123", got)
	}
	if *tx.To() != to {
		t.Errorf("to = %s, want %s", tx.To().Hex(), to.Hex())
	}
}

func TestMintERC20_PacksMintCalldata(t *testing.T) {
	key := freshKey(t)
	rpc := &stubChainTxClient{chain: big.NewInt(31337), gas: big.NewInt(1e9), balance: big.NewInt(1e18)}
	w, err := NewWallet(rpc, nil, key)
	if err != nil {
		t.Fatalf("NewWallet: %v", err)
	}

	token := common.HexToAddress("0xCAFEBABE00000000000000000000000000000001")
	to := common.HexToAddress("0xBEEFCAFE00000000000000000000000000000002")
	if _, err := w.MintERC20(context.Background(), token, to, big.NewInt(1_000_000)); err != nil {
		t.Fatalf("MintERC20: %v", err)
	}
	if len(rpc.sent) != 1 {
		t.Fatalf("sent = %d, want 1", len(rpc.sent))
	}
	data := rpc.sent[0].Data()
	// mint(address,uint256) selector = 0x40c10f19
	if len(data) < 4 || data[0] != 0x40 || data[1] != 0xc1 || data[2] != 0x0f || data[3] != 0x19 {
		t.Errorf("mint selector mismatch, first 4 bytes = % x", data[:4])
	}
	if *rpc.sent[0].To() != token {
		t.Errorf("tx.to = %s, want %s", rpc.sent[0].To().Hex(), token.Hex())
	}
}

func TestSendRaw_SurfacesRPCErrors(t *testing.T) {
	key := freshKey(t)
	rpc := &stubChainTxClient{
		chain: big.NewInt(80002), gas: big.NewInt(1e9), balance: big.NewInt(1e18),
		sendErr: errors.New("boom: rpc unavailable"),
	}
	w, err := NewWallet(rpc, nil, key)
	if err != nil {
		t.Fatalf("NewWallet: %v", err)
	}

	_, err = w.SendNative(context.Background(), common.Address{}, big.NewInt(1))
	if err == nil || !strings.Contains(err.Error(), "boom") {
		t.Errorf("expected error containing 'boom', got %v", err)
	}
}
