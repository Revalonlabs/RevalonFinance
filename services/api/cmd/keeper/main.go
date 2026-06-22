// cmd/keeper runs scheduled background jobs:
//   - APY snapshot every hour
//   - Kalshi health poll every 60s for borrowers with active loans
//   - Liquidation eligibility scan every 5 min
//
// Lightweight in v1 — uses cron-style tickers rather than asynq. asynq workers
// can be wired in when we need durable retries.
package main

import (
	"context"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"go.uber.org/zap"

	"github.com/revalon/api/internal/config"
	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/faucet"
	"github.com/revalon/api/internal/kalshi"
	"github.com/revalon/api/internal/keeperjobs"
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/loans"
)

func main() {
	log, _ := zap.NewProduction()
	if os.Getenv("GO_ENV") == "development" {
		log, _ = zap.NewDevelopment()
	}
	defer func() { _ = log.Sync() }()

	cfg, err := config.Load()
	if err != nil {
		log.Fatal("config", zap.Error(err))
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, dbIdx, err := db.OpenWithFallback(ctx, cfg.DatabaseURLs())
	if err != nil {
		log.Fatal("postgres", zap.Error(err))
	}
	defer pool.Close()
	if dbIdx > 0 {
		log.Warn("postgres connected via fallback URL", zap.Int("fallbackIndex", dbIdx))
	}

	migDir := resolveMigrationsDir()
	if err := db.Migrate(ctx, pool, migDir); err != nil {
		log.Fatal("migrate", zap.Error(err))
	}

	chain, err := contracts.DialWithFallback(ctx, cfg.RPCPrimary, cfg.RPCFallback, cfg.ChainID, contracts.Addresses{
		CTF:                 cfg.ConditionalTokens,
		SettlementAsset:     cfg.SettlementAsset,
		Vault:               cfg.Vault,
		PolicyRegistry:      cfg.PolicyRegistry,
		LoanManager:         cfg.LoanManager,
		LiquidationExecutor: cfg.LiquidationExecutor,
		LendingPool:         cfg.LendingPool,
	})
	if err != nil {
		log.Fatal("rpc", zap.Error(err))
	}

	poolSvc := lendingpool.NewService(pool, chain)
	kalshiSvc := kalshi.NewService(pool, cfg.KalshiBaseURL, deriveKalshiKey(cfg), cfg.KalshiTimeoutMs)
	loanStore := loans.NewStore(pool)

	// MaturityChecker: drives Active→Overdue (markOverdue) and
	// Overdue→LiquidationPending (triggerLiquidation) on the LoanManager.
	// Requires a wallet that holds KEEPER_ROLE on the LoanManager.
	maturity, maturityEnabled := newMaturityChecker(ctx, pool, chain, loanStore, log)

	apy := time.NewTicker(60 * time.Minute)
	kalshiPoll := time.NewTicker(60 * time.Second)
	maturityTicker := time.NewTicker(maturityInterval())
	defer apy.Stop()
	defer kalshiPoll.Stop()
	defer maturityTicker.Stop()

	log.Info("keeper started", zap.Bool("maturityEnabled", maturityEnabled))
	for {
		select {
		case <-ctx.Done():
			return
		case <-apy.C:
			if err := poolSvc.AppendApyPoint(ctx); err != nil {
				log.Warn("apy point", zap.Error(err))
			}
		case <-kalshiPoll.C:
			if err := pollKalshiBorrowers(ctx, pool, kalshiSvc, log); err != nil {
				log.Warn("kalshi poll", zap.Error(err))
			}
		case <-maturityTicker.C:
			if maturity != nil {
				if _, err := maturity.Tick(ctx); err != nil {
					log.Warn("maturity tick", zap.Error(err))
				}
			}
		}
	}
}

// newMaturityChecker builds a MaturityChecker if the keeper has a hot wallet.
// Returns (nil, false) when KEEPER_PRIVATE_KEY is unset — the keeper still
// runs APY/Kalshi jobs but logs a clear warning so operators know the
// liquidation path is inert.
func newMaturityChecker(
	ctx context.Context,
	pool *db.Pool,
	chain *contracts.Client,
	loanStore *loans.Store,
	log *zap.Logger,
) (*keeperjobs.MaturityChecker, bool) {
	keyHex := strings.TrimSpace(os.Getenv("KEEPER_PRIVATE_KEY"))
	if keyHex == "" {
		log.Warn("KEEPER_PRIVATE_KEY unset — maturity/liquidation jobs disabled")
		return nil, false
	}
	wallet, err := faucet.NewWallet(chain.Client, chain, keyHex)
	if err != nil {
		log.Error("keeper wallet", zap.Error(err))
		return nil, false
	}
	log.Info("keeper wallet ready", zap.String("address", wallet.Address().Hex()))
	return keeperjobs.NewMaturityChecker(pool, chain, loanStore, wallet, log), true
}

// maturityInterval is the cadence at which we scan for matured / grace-expired
// loans. Default 30s — fast enough that the UI countdown stays sane and the
// borrower sees state transitions within a few seconds of maturity.
func maturityInterval() time.Duration {
	if v := os.Getenv("KEEPER_MATURITY_INTERVAL_SECONDS"); v != "" {
		if n, err := time.ParseDuration(v + "s"); err == nil && n >= 5*time.Second {
			return n
		}
	}
	return 30 * time.Second
}

// pollKalshiBorrowers scans borrowers with stored Kalshi keys and recomputes
// the health snapshot. Margin call detection lives in kalshi.CheckHealth.
func pollKalshiBorrowers(ctx context.Context, p *db.Pool, k *kalshi.Service, log *zap.Logger) error {
	rows, err := p.Query(ctx, `SELECT DISTINCT address FROM kalshi_api_keys WHERE revoked_at IS NULL`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var addr string
		if err := rows.Scan(&addr); err != nil {
			continue
		}
		addr = strings.ToLower(addr)
		if _, err := k.CheckHealth(ctx, addr); err != nil {
			log.Warn("kalshi address", zap.String("addr", addr), zap.Error(err))
		}
	}
	return rows.Err()
}

func deriveKalshiKey(cfg *config.Config) []byte {
	if len(cfg.PrivyAppSecret) >= 32 {
		return []byte(cfg.PrivyAppSecret)[:32]
	}
	return nil
}

func resolveMigrationsDir() string {
	candidates := []string{"/app/migrations", "./migrations", "../migrations", "../../migrations"}
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			abs, _ := filepath.Abs(c)
			return abs
		}
	}
	return "./migrations"
}
