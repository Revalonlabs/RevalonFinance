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
	"github.com/revalon/api/internal/kalshi"
	"github.com/revalon/api/internal/lendingpool"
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

	pool, err := db.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatal("postgres", zap.Error(err))
	}
	defer pool.Close()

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

	apy := time.NewTicker(60 * time.Minute)
	kalshiPoll := time.NewTicker(60 * time.Second)
	defer apy.Stop()
	defer kalshiPoll.Stop()

	log.Info("keeper started")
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
		}
	}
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
