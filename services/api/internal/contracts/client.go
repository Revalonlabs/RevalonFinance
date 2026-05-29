package contracts

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/ethclient"
)

// Client wraps go-ethereum's ethclient with retry and addresses for the
// Revalon contract suite.
type Client struct {
	*ethclient.Client
	ChainID *big.Int

	CTF                 common.Address
	SettlementAsset     common.Address
	Vault               common.Address
	PolicyRegistry      common.Address
	LoanManager         common.Address
	LiquidationExecutor common.Address
	LendingPool         common.Address

	mu sync.Mutex
}

// Addresses bundles the contract addresses for ergonomic constructor wiring.
type Addresses struct {
	CTF                 string
	SettlementAsset     string
	Vault               string
	PolicyRegistry      string
	LoanManager         string
	LiquidationExecutor string
	LendingPool         string
}

// Dial connects to the RPC URL and verifies the chain ID (with retries).
func Dial(ctx context.Context, rpcURL string, expectedChainID int64, addrs Addresses) (*Client, error) {
	return DialWithFallback(ctx, rpcURL, "", expectedChainID, addrs)
}

func dialOnce(ctx context.Context, rpcURL string, expectedChainID int64, addrs Addresses) (*Client, error) {
	if rpcURL == "" {
		return nil, errors.New("contracts: empty rpcURL")
	}
	c, err := ethclient.DialContext(ctx, rpcURL)
	if err != nil {
		return nil, fmt.Errorf("contracts: dial: %w", err)
	}
	chain, err := c.ChainID(ctx)
	if err != nil {
		return nil, fmt.Errorf("contracts: chainId: %w", err)
	}
	if expectedChainID != 0 && chain.Int64() != expectedChainID {
		return nil, fmt.Errorf("contracts: chain mismatch want=%d have=%d", expectedChainID, chain.Int64())
	}
	return &Client{
		Client:              c,
		ChainID:             chain,
		CTF:                 common.HexToAddress(addrs.CTF),
		SettlementAsset:     common.HexToAddress(addrs.SettlementAsset),
		Vault:               common.HexToAddress(addrs.Vault),
		PolicyRegistry:      common.HexToAddress(addrs.PolicyRegistry),
		LoanManager:         common.HexToAddress(addrs.LoanManager),
		LiquidationExecutor: common.HexToAddress(addrs.LiquidationExecutor),
		LendingPool:         common.HexToAddress(addrs.LendingPool),
	}, nil
}

// CallView executes an eth_call and decodes outputs into `out` using the
// provided ABI / method.
func (c *Client) CallView(ctx context.Context, abiObj abi.ABI, to common.Address, method string, args ...any) ([]any, error) {
	data, err := abiObj.Pack(method, args...)
	if err != nil {
		return nil, fmt.Errorf("contracts: pack %s: %w", method, err)
	}
	msg := ethereum.CallMsg{To: &to, Data: data}
	out, err := c.CallContract(ctx, msg, nil)
	if err != nil {
		return nil, fmt.Errorf("contracts: call %s: %w", method, err)
	}
	return abiObj.Unpack(method, out)
}

// BalanceOfCTF returns the borrower's holding of `tokenID` at the CTF.
func (c *Client) BalanceOfCTF(ctx context.Context, owner common.Address, tokenID *big.Int) (*big.Int, error) {
	out, err := c.CallView(ctx, ConditionalTokensABI, c.CTF, "balanceOf", owner, tokenID)
	if err != nil {
		return nil, err
	}
	return out[0].(*big.Int), nil
}

// BatchBalanceOfCTF returns balances for many (owner, tokenId) pairs.
func (c *Client) BatchBalanceOfCTF(ctx context.Context, owners []common.Address, ids []*big.Int) ([]*big.Int, error) {
	out, err := c.CallView(ctx, ConditionalTokensABI, c.CTF, "balanceOfBatch", owners, ids)
	if err != nil {
		return nil, err
	}
	return out[0].([]*big.Int), nil
}

// PolicyConfig is a snapshot read of every PolicyRegistry view we care about.
type PolicyConfig struct {
	Mode                 uint8
	PolicySigner         common.Address
	PolicyVersion        uint64
	LtvFloorBps          uint16
	LtvRiskBps           uint16
	LtvKalshiFloorBps    uint16
	LtvKalshiRiskBps     uint16
	PerBorrowerCap       *big.Int
	GlobalCap            *big.Int
	MinLoanPrincipal     *big.Int
	QuoteValiditySeconds uint64
	MinLoanTermSeconds   uint64
	MaxLoanTermSeconds   uint64
	KalshiDepositBps     *big.Int
	KalshiFeePremiumBps  uint16
}

// FetchPolicy returns a fresh snapshot of the PolicyRegistry. Cheap enough to
// call hourly via the system_config syncer; should NOT be in the hot quote path.
func (c *Client) FetchPolicy(ctx context.Context) (*PolicyConfig, error) {
	pc := &PolicyConfig{}
	calls := []struct {
		Name string
		Out  any
	}{
		{"systemMode", &pc.Mode},
		{"policySigner", &pc.PolicySigner},
		{"policyVersion", &pc.PolicyVersion},
		{"ltvFloorBps", &pc.LtvFloorBps},
		{"ltvRiskBps", &pc.LtvRiskBps},
		{"ltvKalshiFloorBps", &pc.LtvKalshiFloorBps},
		{"ltvKalshiRiskBps", &pc.LtvKalshiRiskBps},
		{"perBorrowerCap", &pc.PerBorrowerCap},
		{"globalCap", &pc.GlobalCap},
		{"minLoanPrincipal", &pc.MinLoanPrincipal},
		{"quoteValiditySeconds", &pc.QuoteValiditySeconds},
		{"minLoanTermSeconds", &pc.MinLoanTermSeconds},
		{"maxLoanTermSeconds", &pc.MaxLoanTermSeconds},
		{"kalshiSecurityDepositBps", &pc.KalshiDepositBps},
		{"kalshiFeePremiumBps", &pc.KalshiFeePremiumBps},
	}
	deadline, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	for _, call := range calls {
		out, err := c.CallView(deadline, PolicyRegistryABI, c.PolicyRegistry, call.Name)
		if err != nil {
			return nil, err
		}
		switch v := call.Out.(type) {
		case *uint8:
			*v = out[0].(uint8)
		case *uint16:
			*v = out[0].(uint16)
		case *uint64:
			*v = out[0].(uint64)
		case **big.Int:
			*v = out[0].(*big.Int)
		case *common.Address:
			*v = out[0].(common.Address)
		}
	}
	return pc, nil
}

// IsBorrowerAllowlisted reports whether the wallet may call RelayLoanManager.openLoan
// when the policy registry has allowlistRequired enabled.
func (c *Client) IsBorrowerAllowlisted(ctx context.Context, borrower common.Address) (bool, error) {
	out, err := c.CallView(ctx, PolicyRegistryABI, c.PolicyRegistry, "isBorrowerAllowlisted", borrower)
	if err != nil {
		return false, err
	}
	return out[0].(bool), nil
}

// PoolStateOnChain mirrors the LendingPool views in one struct.
type PoolStateOnChain struct {
	TotalLenderAssets  *big.Int
	DeployedCapital    *big.Int
	ReserveFundBalance *big.Int
	TotalSupply        *big.Int
	ExchangeRate       *big.Int
	UtilisationBps     *big.Int
	DepositsCumulative *big.Int
}

// FetchPoolState reads pool views in parallel.
func (c *Client) FetchPoolState(ctx context.Context) (*PoolStateOnChain, error) {
	deadline, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	view := func(method string) (*big.Int, error) {
		out, err := c.CallView(deadline, LendingPoolABI, c.LendingPool, method)
		if err != nil {
			return nil, err
		}
		return out[0].(*big.Int), nil
	}
	pool := &PoolStateOnChain{}
	var err error
	if pool.TotalLenderAssets, err = view("totalLenderAssets"); err != nil {
		return nil, err
	}
	if pool.DeployedCapital, err = view("deployedCapital"); err != nil {
		return nil, err
	}
	if pool.ReserveFundBalance, err = view("reserveFundBalance"); err != nil {
		return nil, err
	}
	if pool.TotalSupply, err = view("totalSupply"); err != nil {
		return nil, err
	}
	if pool.ExchangeRate, err = view("exchangeRate"); err != nil {
		return nil, err
	}
	if pool.UtilisationBps, err = view("utilisationBps"); err != nil {
		return nil, err
	}
	if pool.DepositsCumulative, err = view("totalDepositsCumulative"); err != nil {
		return nil, err
	}
	return pool, nil
}

// PoolBalanceOf returns rlUSDC balance for an address.
func (c *Client) PoolBalanceOf(ctx context.Context, addr common.Address) (*big.Int, error) {
	out, err := c.CallView(ctx, LendingPoolABI, c.LendingPool, "balanceOf", addr)
	if err != nil {
		return nil, err
	}
	return out[0].(*big.Int), nil
}

// ERC20BalanceOf returns the ERC20 balance of `owner` for the given token.
// Returns zero when the chain client is nil/unconfigured so the API stays
// graceful in pure-DB environments (CI, unit tests, demo).
func (c *Client) ERC20BalanceOf(ctx context.Context, token, owner common.Address) (*big.Int, error) {
	if c == nil || c.Client == nil || token == (common.Address{}) {
		return new(big.Int), nil
	}
	out, err := c.CallView(ctx, ERC20ABI, token, "balanceOf", owner)
	if err != nil {
		return nil, fmt.Errorf("erc20 balanceOf: %w", err)
	}
	return out[0].(*big.Int), nil
}

// ERC20Allowance returns the (owner, spender) allowance for the token.
func (c *Client) ERC20Allowance(ctx context.Context, token, owner, spender common.Address) (*big.Int, error) {
	if c == nil || c.Client == nil || token == (common.Address{}) {
		return new(big.Int), nil
	}
	out, err := c.CallView(ctx, ERC20ABI, token, "allowance", owner, spender)
	if err != nil {
		return nil, fmt.Errorf("erc20 allowance: %w", err)
	}
	return out[0].(*big.Int), nil
}

// CTFPayoutDenominator returns 0 until UMA has resolved the market and the
// sum of payouts thereafter. The liquidation planner uses this to decide
// merge-only vs redeem paths (see RelayLiquidationExecutor.executeRedeem).
func (c *Client) CTFPayoutDenominator(ctx context.Context, conditionID [32]byte) (*big.Int, error) {
	if c == nil || c.Client == nil || c.CTF == (common.Address{}) {
		return new(big.Int), nil
	}
	out, err := c.CallView(ctx, ConditionalTokensABI, c.CTF, "payoutDenominator", conditionID)
	if err != nil {
		return nil, fmt.Errorf("ctf payoutDenominator: %w", err)
	}
	return out[0].(*big.Int), nil
}

// CTFPayoutNumerator returns payouts[index] for a resolved condition.
// Used by the executor planner to map indexSet → winning side.
func (c *Client) CTFPayoutNumerator(ctx context.Context, conditionID [32]byte, index *big.Int) (*big.Int, error) {
	if c == nil || c.Client == nil || c.CTF == (common.Address{}) {
		return new(big.Int), nil
	}
	out, err := c.CallView(ctx, ConditionalTokensABI, c.CTF, "payoutNumerators", conditionID, index)
	if err != nil {
		return nil, fmt.Errorf("ctf payoutNumerators: %w", err)
	}
	return out[0].(*big.Int), nil
}

// LoanManagerGracePeriod reads the configured grace window (seconds).
func (c *Client) LoanManagerGracePeriod(ctx context.Context) (*big.Int, error) {
	if c == nil || c.Client == nil || c.LoanManager == (common.Address{}) {
		return new(big.Int), nil
	}
	out, err := c.CallView(ctx, LoanManagerABI, c.LoanManager, "gracePeriod")
	if err != nil {
		return nil, fmt.Errorf("lm gracePeriod: %w", err)
	}
	// uint48 decodes as *big.Int.
	return out[0].(*big.Int), nil
}
