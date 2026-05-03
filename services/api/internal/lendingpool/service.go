// Package lendingpool tracks lender positions, computes APY metrics and
// surfaces /pool/* endpoints. Pool state is materialised by the reconciler
// from on-chain Deposit / Withdraw / YieldAccrued events.
package lendingpool

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/pkg/money"
)

type PoolStats struct {
	TotalDepositsAtomic        string `json:"totalDepositsAtomic"`
	DeployedCapitalAtomic      string `json:"deployedCapitalAtomic"`
	ReserveFundAtomic          string `json:"reserveFundAtomic"`
	ExchangeRate               string `json:"exchangeRate"`
	ApyBps                     int    `json:"apyBps"`
	UtilisationBps             int    `json:"utilisationBps"`
	Trailing30dApyBps          int    `json:"trailing30dApyBps"`
	Zone                       string `json:"zone"`
	WithdrawalQueueDepthAtomic string `json:"withdrawalQueueDepthAtomic"`
	ReserveTopupBudgetAtomic   string `json:"reserveTopupBudgetAtomic"`
}

type LenderPosition struct {
	Address                string `json:"address"`
	RlUsdcBalanceAtomic    string `json:"rlUsdcBalanceAtomic"`
	UsdcDepositedAtomic    string `json:"usdcDepositedAtomic"`
	CurrentUsdcValueAtomic string `json:"currentUsdcValueAtomic"`
	YieldEarnedAtomic      string `json:"yieldEarnedAtomic"`
	ExchangeRate           string `json:"exchangeRate"`
	LastUpdatedAt          int64  `json:"lastUpdatedAt"`
}

type ApyDataPoint struct {
	Ts             int64  `json:"ts"`
	ApyBps         int    `json:"apyBps"`
	ExchangeRate   string `json:"exchangeRate"`
	UtilisationBps int    `json:"utilisationBps"`
}

type Service struct {
	db    *db.Pool
	chain *contracts.Client
}

func NewService(p *db.Pool, c *contracts.Client) *Service { return &Service{db: p, chain: c} }

// SyncFromChain refreshes pool_state from on-chain views.
// Caller (reconciler) handles cadence.
func (s *Service) SyncFromChain(ctx context.Context) error {
	state, err := s.chain.FetchPoolState(ctx)
	if err != nil {
		return err
	}
	zone := classifyZone(state.UtilisationBps.Int64())
	_, err = s.db.Exec(ctx, `
        UPDATE pool_state SET
          total_deposits_atomic   = $1::numeric,
          total_lender_assets_atomic = $2::numeric,
          deployed_capital_atomic = $3::numeric,
          reserve_fund_atomic     = $4::numeric,
          rl_usdc_supply_atomic   = $5::numeric,
          exchange_rate_e18       = $6::numeric,
          utilisation_bps         = $7,
          zone                    = $8,
          last_updated_at         = now()
        WHERE id = 1`,
		state.DepositsCumulative.String(),
		state.TotalLenderAssets.String(),
		state.DeployedCapital.String(),
		state.ReserveFundBalance.String(),
		state.TotalSupply.String(),
		state.ExchangeRate.String(),
		state.UtilisationBps.Int64(),
		zone,
	)
	return err
}

// Stats returns the cached pool snapshot from `pool_state`.
func (s *Service) Stats(ctx context.Context) (*PoolStats, error) {
	row := s.db.QueryRow(ctx, `
        SELECT total_deposits_atomic::text, deployed_capital_atomic::text,
               reserve_fund_atomic::text, exchange_rate_e18::text,
               apy_bps, utilisation_bps, zone
          FROM pool_state WHERE id = 1`)
	out := &PoolStats{}
	var rateE18 string
	if err := row.Scan(&out.TotalDepositsAtomic, &out.DeployedCapitalAtomic,
		&out.ReserveFundAtomic, &rateE18, &out.ApyBps, &out.UtilisationBps, &out.Zone); err != nil {
		return nil, err
	}
	out.ExchangeRate = formatRateE18(rateE18)

	// trailing30d APY from pool_apy_points
	var apy30 int
	_ = s.db.QueryRow(ctx, `
        SELECT COALESCE(AVG(apy_bps), 0)::int
          FROM pool_apy_points
         WHERE ts >= $1`, time.Now().Add(-30*24*time.Hour).Unix()).Scan(&apy30)
	out.Trailing30dApyBps = apy30
	out.WithdrawalQueueDepthAtomic = "0"
	out.ReserveTopupBudgetAtomic = money.FromInt(500).AtomicString()
	return out, nil
}

// Position returns the lender's view (rlUSDC balance, USDC value, yield earned).
func (s *Service) Position(ctx context.Context, address string) (*LenderPosition, error) {
	if !common.IsHexAddress(address) {
		return nil, errors.New("lendingpool: bad address")
	}
	addr := strings.ToLower(common.HexToAddress(address).Hex())

	rl, err := s.chain.PoolBalanceOf(ctx, common.HexToAddress(addr))
	if err != nil {
		return nil, fmt.Errorf("lendingpool: chain balance: %w", err)
	}
	state, err := s.chain.FetchPoolState(ctx)
	if err != nil {
		return nil, err
	}
	rateE18 := state.ExchangeRate
	// usdcValue = rl * rate / 1e18
	value := new(big.Int).Mul(rl, rateE18)
	value.Quo(value, big.NewInt(1).Exp(big.NewInt(10), big.NewInt(18), nil))

	// Read DB-tracked deposits/withdrawals for yield earned approx.
	var deposited, withdrawn string
	err = s.db.QueryRow(ctx, `
        SELECT COALESCE(usdc_deposited_atomic::text, '0'),
               COALESCE(usdc_withdrawn_atomic::text, '0')
          FROM lender_positions WHERE address = $1`, addr).Scan(&deposited, &withdrawn)
	if err != nil && !db.IsNoRows(err) {
		return nil, err
	}
	dep := mustAtomic(deposited)
	wd := mustAtomic(withdrawn)
	currentValue := money.FromBigInt(value)
	yieldEarned := currentValue.Add(wd).Sub(dep)
	if yieldEarned.IsNegative() {
		yieldEarned = money.Zero()
	}

	return &LenderPosition{
		Address:                addr,
		RlUsdcBalanceAtomic:    rl.String(),
		UsdcDepositedAtomic:    dep.AtomicString(),
		CurrentUsdcValueAtomic: currentValue.AtomicString(),
		YieldEarnedAtomic:      yieldEarned.AtomicString(),
		ExchangeRate:           formatRateE18(rateE18.String()),
		LastUpdatedAt:          time.Now().Unix(),
	}, nil
}

// ApplyDeposit / ApplyWithdraw are called by the reconciler.
func (s *Service) ApplyDeposit(ctx context.Context, address string, usdc *big.Int, rl *big.Int) error {
	addr := strings.ToLower(common.HexToAddress(address).Hex())
	_, err := s.db.Exec(ctx, `
        INSERT INTO lender_positions (address, rl_usdc_balance_atomic, usdc_deposited_atomic, last_updated_at)
        VALUES ($1, $2::numeric, $3::numeric, now())
        ON CONFLICT (address) DO UPDATE SET
            rl_usdc_balance_atomic = lender_positions.rl_usdc_balance_atomic + $2::numeric,
            usdc_deposited_atomic  = lender_positions.usdc_deposited_atomic  + $3::numeric,
            last_updated_at = now()`,
		addr, rl.String(), usdc.String())
	return err
}

func (s *Service) ApplyWithdraw(ctx context.Context, address string, usdc *big.Int, rl *big.Int) error {
	addr := strings.ToLower(common.HexToAddress(address).Hex())
	_, err := s.db.Exec(ctx, `
        INSERT INTO lender_positions (address, rl_usdc_balance_atomic, usdc_withdrawn_atomic, last_updated_at)
        VALUES ($1, 0, $2::numeric, now())
        ON CONFLICT (address) DO UPDATE SET
            rl_usdc_balance_atomic = GREATEST(lender_positions.rl_usdc_balance_atomic - $3::numeric, 0),
            usdc_withdrawn_atomic  = lender_positions.usdc_withdrawn_atomic  + $2::numeric,
            last_updated_at = now()`,
		addr, usdc.String(), rl.String())
	return err
}

// ApyHistory returns the trailing N day APY chart data.
func (s *Service) ApyHistory(ctx context.Context, days int) ([]ApyDataPoint, error) {
	if days <= 0 || days > 365 {
		days = 30
	}
	rows, err := s.db.Query(ctx, `
        SELECT ts, apy_bps, exchange_rate_e18::text, utilisation_bps
          FROM pool_apy_points
         WHERE ts >= $1
         ORDER BY ts ASC`, time.Now().Add(-time.Duration(days)*24*time.Hour).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var pts []ApyDataPoint
	for rows.Next() {
		var p ApyDataPoint
		var rate string
		if err := rows.Scan(&p.Ts, &p.ApyBps, &rate, &p.UtilisationBps); err != nil {
			return nil, err
		}
		p.ExchangeRate = formatRateE18(rate)
		pts = append(pts, p)
	}
	return pts, rows.Err()
}

// AppendApyPoint records an hourly snapshot. Called by the keeper.
func (s *Service) AppendApyPoint(ctx context.Context) error {
	state, err := s.chain.FetchPoolState(ctx)
	if err != nil {
		return err
	}
	// APY estimate: fee per loan × loans per year × utilisation / TVL.
	// Simplified for v1 — protocol top-ups stabilise floor at 600 bps. Replace
	// with a proper accrual model in V1 hardening.
	apy := 600
	if state.UtilisationBps != nil && state.UtilisationBps.Int64() > 3000 {
		apy = 800
	}
	if state.UtilisationBps != nil && state.UtilisationBps.Int64() > 7500 {
		apy = 1200
	}

	_, err = s.db.Exec(ctx, `
        INSERT INTO pool_apy_points (ts, apy_bps, exchange_rate_e18, utilisation_bps, total_assets_atomic)
        VALUES ($1, $2, $3::numeric, $4, $5::numeric)
        ON CONFLICT (ts) DO NOTHING`,
		time.Now().Unix(), apy, state.ExchangeRate.String(),
		state.UtilisationBps.Int64(), state.TotalLenderAssets.String())
	return err
}

// classifyZone maps utilisation bps to the zone label per system design §6.5.
func classifyZone(bps int64) string {
	switch {
	case bps >= 9500:
		return "emergency"
	case bps >= 9000:
		return "critical"
	case bps >= 8000:
		return "high"
	case bps >= 3000:
		return "optimal"
	default:
		return "idle"
	}
}

func mustAtomic(s string) money.Atomic {
	a, err := money.FromAtomicString(s)
	if err != nil {
		return money.Zero()
	}
	return a
}

// formatRateE18 prints the e18-scaled rate as a decimal string with 6 fractional digits.
func formatRateE18(rate string) string {
	if rate == "" {
		return "1.000000"
	}
	r := new(big.Int)
	if _, ok := r.SetString(rate, 10); !ok {
		return "1.000000"
	}
	whole := new(big.Int).Quo(r, big.NewInt(1).Exp(big.NewInt(10), big.NewInt(18), nil))
	rem := new(big.Int).Mod(r, big.NewInt(1).Exp(big.NewInt(10), big.NewInt(18), nil))
	frac := new(big.Int).Quo(rem, big.NewInt(1).Exp(big.NewInt(10), big.NewInt(12), nil))
	return fmt.Sprintf("%s.%06d", whole.String(), frac.Int64())
}
