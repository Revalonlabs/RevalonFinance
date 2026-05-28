package faucet

import (
	"context"
	"crypto/ecdsa"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"

	"github.com/revalon/api/internal/contracts"
)

// ChainTxClient is the minimal subset of go-ethereum's ethclient that the
// faucet needs. Splitting the interface lets us swap an in-memory fake into
// the unit tests without spinning up a real RPC.
type ChainTxClient interface {
	ChainID(ctx context.Context) (*big.Int, error)
	NonceAt(ctx context.Context, account common.Address, blockNumber *big.Int) (uint64, error)
	PendingNonceAt(ctx context.Context, account common.Address) (uint64, error)
	SuggestGasPrice(ctx context.Context) (*big.Int, error)
	BalanceAt(ctx context.Context, account common.Address, blockNumber *big.Int) (*big.Int, error)
	EstimateGas(ctx context.Context, msg ethereum.CallMsg) (uint64, error)
	SendTransaction(ctx context.Context, tx *types.Transaction) error
	TransactionReceipt(ctx context.Context, txHash common.Hash) (*types.Receipt, error)
}

// erc20Reader is the read-only ERC20 calls we need (balanceOf only — symbol &
// decimals are static for the testnet tokens).
type erc20Reader interface {
	CallView(ctx context.Context, abiObj abi.ABI, to common.Address, method string, args ...any) ([]any, error)
}

// Wallet wraps the deployer ECDSA key and serialises every transaction with
// a strict sync.Mutex so we never race the nonce. This keeps the code simple
// and predictable on testnet — for higher throughput we'd swap in OZ Defender.
type Wallet struct {
	key     *ecdsa.PrivateKey
	addr    common.Address
	chainID *big.Int
	rpc     ChainTxClient
	read    erc20Reader

	mu      sync.Mutex
	chainOK bool
}

// NewWallet parses `privKeyHex` (with or without 0x prefix) and returns a Wallet
// bound to the given chain client. Returns an error if the key is invalid.
func NewWallet(rpc ChainTxClient, read erc20Reader, privKeyHex string) (*Wallet, error) {
	cleaned := strings.TrimPrefix(strings.TrimSpace(privKeyHex), "0x")
	if cleaned == "" {
		return nil, errors.New("faucet: empty private key")
	}
	k, err := crypto.HexToECDSA(cleaned)
	if err != nil {
		return nil, fmt.Errorf("faucet: parse key: %w", err)
	}
	pub, ok := k.Public().(*ecdsa.PublicKey)
	if !ok {
		return nil, errors.New("faucet: bad public key")
	}
	return &Wallet{
		key:  k,
		addr: crypto.PubkeyToAddress(*pub),
		rpc:  rpc,
		read: read,
	}, nil
}

// Address returns the deployer/faucet wallet address.
func (w *Wallet) Address() common.Address { return w.addr }

// ensureChainID memoises the chain id read on first use — saves an RPC per call.
func (w *Wallet) ensureChainID(ctx context.Context) (*big.Int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.chainOK {
		return w.chainID, nil
	}
	id, err := w.rpc.ChainID(ctx)
	if err != nil {
		return nil, err
	}
	w.chainID = id
	w.chainOK = true
	return id, nil
}

// callOpts encodes the gas / nonce decisions we make for a single transaction.
type callOpts struct {
	to       common.Address
	data     []byte
	value    *big.Int
	gasLimit uint64
	gasPrice *big.Int
}

// sendRaw does the nonce + gas dance and returns the on-chain tx hash.
//
// Hot path (mutex held for the whole call):
//  1. Fetch pending nonce (so back-to-back claims don't collide)
//  2. Pick gas price (caller-provided overrides RPC suggestion)
//  3. Estimate gas if `gasLimit == 0`, with a 25% safety margin
//  4. Sign and broadcast
func (w *Wallet) sendRaw(ctx context.Context, opts callOpts) (common.Hash, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	chainID, err := w.rpc.ChainID(ctx)
	if err != nil {
		return common.Hash{}, fmt.Errorf("faucet: chainID: %w", err)
	}

	nonce, err := w.rpc.PendingNonceAt(ctx, w.addr)
	if err != nil {
		return common.Hash{}, fmt.Errorf("faucet: nonce: %w", err)
	}

	gasPrice := opts.gasPrice
	if gasPrice == nil || gasPrice.Sign() == 0 {
		gasPrice, err = w.rpc.SuggestGasPrice(ctx)
		if err != nil {
			return common.Hash{}, fmt.Errorf("faucet: gas price: %w", err)
		}
		// Bump 20% so Amoy mempool actually accepts the tx.
		bump := new(big.Int).Mul(gasPrice, big.NewInt(120))
		gasPrice = bump.Div(bump, big.NewInt(100))
	}

	value := opts.value
	if value == nil {
		value = new(big.Int)
	}

	gasLimit := opts.gasLimit
	if gasLimit == 0 {
		est, err := w.rpc.EstimateGas(ctx, ethereum.CallMsg{
			From:     w.addr,
			To:       &opts.to,
			GasPrice: gasPrice,
			Value:    value,
			Data:     opts.data,
		})
		if err != nil {
			// Fall back to a generous default — better than failing the entire claim.
			est = 250_000
		}
		gasLimit = est + est/4
	}

	tx := types.NewTx(&types.LegacyTx{
		Nonce:    nonce,
		GasPrice: gasPrice,
		Gas:      gasLimit,
		To:       &opts.to,
		Value:    value,
		Data:     opts.data,
	})

	signed, err := types.SignTx(tx, types.NewEIP155Signer(chainID), w.key)
	if err != nil {
		return common.Hash{}, fmt.Errorf("faucet: sign: %w", err)
	}

	if err := w.rpc.SendTransaction(ctx, signed); err != nil {
		return common.Hash{}, fmt.Errorf("faucet: send: %w", err)
	}
	return signed.Hash(), nil
}

// sendConfirmed simulates, broadcasts, and waits until the tx succeeds on-chain.
// Returns the hash even when confirmation fails so callers can surface it in errors.
func (w *Wallet) sendConfirmed(ctx context.Context, opts callOpts) (common.Hash, error) {
	msg := ethereum.CallMsg{
		From:  w.addr,
		To:    &opts.to,
		Value: opts.value,
		Data:  opts.data,
	}
	if msg.Value == nil {
		msg.Value = new(big.Int)
	}
	if _, err := w.rpc.EstimateGas(ctx, msg); err != nil {
		return common.Hash{}, fmt.Errorf("faucet: simulation reverted: %w", err)
	}

	hash, err := w.sendRaw(ctx, opts)
	if err != nil {
		return hash, err
	}
	if err := w.waitForReceipt(ctx, hash); err != nil {
		return hash, err
	}
	return hash, nil
}

func (w *Wallet) waitForReceipt(ctx context.Context, hash common.Hash) error {
	deadline := time.Now().Add(90 * time.Second)
	for {
		receipt, err := w.rpc.TransactionReceipt(ctx, hash)
		if err == nil && receipt != nil {
			if receipt.Status == types.ReceiptStatusSuccessful {
				return nil
			}
			return fmt.Errorf("transaction reverted on chain (%s)", hash.Hex())
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("transaction confirmation timeout (%s)", hash.Hex())
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(1500 * time.Millisecond):
		}
	}
}

// SendCall is a public, ABI-aware wrapper around `sendRaw` so callers outside
// the faucet package (e.g. the keeper) can submit signed transactions using
// the same wallet semantics (mutex-serialised nonces, EIP-155 signing, 20%
// gas-price bump, 25% gas-limit margin). Pass `gasLimit=0` to auto-estimate.
//
// This intentionally does NOT poll for receipts — callers that need a tx hash
// only (fire-and-forget keeper jobs) avoid the latency, and callers that
// need a receipt can use chain.TransactionReceipt themselves.
func (w *Wallet) SendCall(
	ctx context.Context,
	to common.Address,
	abiObj abi.ABI,
	method string,
	args ...any,
) (common.Hash, error) {
	data, err := abiObj.Pack(method, args...)
	if err != nil {
		return common.Hash{}, fmt.Errorf("faucet: pack %s: %w", method, err)
	}
	return w.sendRaw(ctx, callOpts{to: to, data: data})
}

// MintERC20 calls `mint(to, amount)` on a MockPUSD/MockUSDC and returns the tx hash.
func (w *Wallet) MintERC20(ctx context.Context, token, to common.Address, amount *big.Int) (common.Hash, error) {
	data, err := contracts.MintableERC20ABI.Pack("mint", to, amount)
	if err != nil {
		return common.Hash{}, fmt.Errorf("faucet: pack mint: %w", err)
	}
	return w.sendConfirmed(ctx, callOpts{to: token, data: data, gasLimit: 120_000})
}

// MintCTFPositions calls `mintTestPositions(conditionId, yesQty, noQty)` on MockCTF.
//
// IMPORTANT: MockCTF.mintTestPositions credits msg.sender. When called from the
// deployer wallet, the YES/NO tokens land in the deployer's balance — NOT the
// user's. The faucet flow therefore does NOT call this server-side; instead
// the backend drips POL + pUSD + USDC and the frontend uses the user's signer
// to invoke mintTestPositions directly via wagmi. This helper is retained for
// tests and admin-side seeding of the deployer's stockpile.
func (w *Wallet) MintCTFPositions(ctx context.Context, ctf common.Address, conditionID [32]byte, yesQty, noQty *big.Int) (common.Hash, error) {
	data, err := contracts.MintableCTFABI.Pack("mintTestPositions", conditionID, yesQty, noQty)
	if err != nil {
		return common.Hash{}, fmt.Errorf("faucet: pack mintTestPositions: %w", err)
	}
	return w.sendRaw(ctx, callOpts{to: ctf, data: data, gasLimit: 220_000})
}

// SendNative transfers `wei` POL from the deployer to `to`. Used to top up
// connected wallets so they have enough gas for the ERC-1155 mint + the
// borrow flow.
func (w *Wallet) SendNative(ctx context.Context, to common.Address, wei *big.Int) (common.Hash, error) {
	return w.sendConfirmed(ctx, callOpts{to: to, value: wei, gasLimit: 30_000})
}

// BalanceOf returns the recipient's native (POL) balance in wei.
func (w *Wallet) BalanceOf(ctx context.Context, addr common.Address) (*big.Int, error) {
	return w.rpc.BalanceAt(ctx, addr, nil)
}

// ERC20BalanceOf reads `balanceOf(addr)` from a MockPUSD/MockUSDC contract.
func (w *Wallet) ERC20BalanceOf(ctx context.Context, token, addr common.Address) (*big.Int, error) {
	if w.read == nil {
		return new(big.Int), nil
	}
	out, err := w.read.CallView(ctx, contracts.MintableERC20ABI, token, "balanceOf", addr)
	if err != nil {
		return new(big.Int), nil
	}
	if len(out) == 0 {
		return new(big.Int), nil
	}
	bi, ok := out[0].(*big.Int)
	if !ok {
		return new(big.Int), nil
	}
	return bi, nil
}

// ConditionIDFromHex parses a 0x-prefixed 32-byte hex string into [32]byte.
func ConditionIDFromHex(s string) ([32]byte, error) {
	var out [32]byte
	clean := strings.TrimPrefix(strings.TrimSpace(strings.ToLower(s)), "0x")
	if len(clean) != 64 {
		return out, fmt.Errorf("faucet: conditionId must be 32 bytes, got %d hex chars", len(clean))
	}
	b, err := common.ParseHexOrString(s)
	if err != nil {
		return out, err
	}
	if len(b) != 32 {
		return out, errors.New("faucet: conditionId must decode to 32 bytes")
	}
	copy(out[:], b)
	return out, nil
}

// dontInline keeps `time` / `_` referenced when the unused-helpers warning fires
// in older Go versions. Cheap no-op.
var _ = time.Second
