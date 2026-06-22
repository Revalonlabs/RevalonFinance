// cmd/reconciler is a standalone process that runs ONLY the chain → DB
// reconciliation loop. Same code path as the api binary, but isolated for
// production (the API can be horizontally scaled while exactly one reconciler
// process runs in the cluster).
package main

import (
	"context"
	"errors"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"go.uber.org/zap"

	"github.com/revalon/api/internal/config"
	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/liquidation"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/markets"
	"github.com/revalon/api/internal/portfolio"
	"github.com/revalon/api/internal/quotes"
	"github.com/revalon/api/internal/reconciler"
	"github.com/revalon/api/internal/signer"
	"github.com/revalon/api/internal/underwriting"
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

	signerKey, err := buildSigner(ctx, cfg, log)
	if err != nil {
		log.Fatal("signer", zap.Error(err))
	}

	mStore := markets.NewStore(pool)
	loansStore := loans.NewStore(pool)
	portfolioSvc := portfolio.NewService(chain, mStore, pool, log)
	featureStore := underwriting.NewFeatureStore(pool)
	ltvEngine := &underwriting.LTVEngine{
		BaseFloorLTVBPS: cfg.DynamicLTVBaseFloorBPS,
		BaseRiskLTVBPS:  cfg.DynamicLTVBaseRiskBPS,
	}
	quotesSvc := quotes.NewService(pool, chain, signerKey, portfolioSvc, underwriting.FeeTierConfig{}, ltvEngine, featureStore, log)
	poolSvc := lendingpool.NewService(pool, chain)
	liqSvc := liquidation.NewService(pool, loansStore)

	rec := reconciler.New(chain, loansStore, quotesSvc, poolSvc, liqSvc, log, uint64(cfg.BlockConfirmations))
	if err := rec.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
		log.Fatal("reconciler", zap.Error(err))
	}
}

func buildSigner(ctx context.Context, cfg *config.Config, log *zap.Logger) (signer.SignerKey, error) {
	if cfg.KMSKeyID != "" {
		return signer.NewKMSKey(ctx, cfg.KMSRegion, cfg.KMSKeyID)
	}
	if cfg.PolicySignerPrivateKey == "" {
		return nil, errors.New("policy signer key missing")
	}
	log.Warn("using LOCAL dev signer in reconciler — should match api")
	return signer.NewLocalKey(cfg.PolicySignerPrivateKey)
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
