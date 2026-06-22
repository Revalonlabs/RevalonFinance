// cmd/api is the main HTTP entry point for the Revalon Go backend.
//
// Boots:
//   - Postgres (Neon) connection pool, runs migrations on startup
//   - Redis client (rate limiting, asynq enqueue endpoints later)
//   - Ethereum RPC client + ABI bindings
//   - PolicySigner (KMS in prod, local dev key in development)
//   - Privy JWKS auth middleware
//   - Reconciler goroutine (chain → DB) and keeper periodic jobs
//   - Gin router from internal/httpapi
package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/config"
	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/drift"
	"github.com/revalon/api/internal/faucet"
	"github.com/revalon/api/internal/httpapi"
	"github.com/revalon/api/internal/invites"
	"github.com/revalon/api/internal/kalshi"
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/liquidation"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/markets"
	"github.com/revalon/api/internal/marketsync"
	"github.com/revalon/api/internal/middleware"
	"github.com/revalon/api/internal/monitoring"
	"github.com/revalon/api/internal/portfolio"
	"github.com/revalon/api/internal/quotes"
	"github.com/revalon/api/internal/reconciler"
	"github.com/revalon/api/internal/signer"
	"github.com/revalon/api/internal/streams"
	"github.com/revalon/api/internal/underwriting"
	"github.com/revalon/api/internal/userprofile"
)

func main() {
	log := buildLogger()
	defer func() { _ = log.Sync() }()

	cfg, err := config.Load()
	if err != nil {
		log.Fatal("config", zap.Error(err))
	}
	log.Info("config loaded",
		zap.String("env", cfg.GoEnv),
		zap.Int64("chainId", cfg.ChainID),
		zap.String("addr", cfg.HTTPAddr),
	)

	rootCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	pool, dbIdx, err := db.OpenWithFallback(rootCtx, cfg.DatabaseURLs())
	if err != nil {
		log.Fatal("postgres", zap.Error(err))
	}
	defer pool.Close()
	if dbIdx > 0 {
		log.Warn("postgres connected via fallback URL",
			zap.Int("fallbackIndex", dbIdx),
			zap.Int("poolSize", len(cfg.DatabaseURLs())),
		)
	}

	migDir := resolveMigrationsDir()
	if err := db.Migrate(rootCtx, pool, migDir); err != nil {
		log.Fatal("migrate", zap.Error(err), zap.String("dir", migDir))
	}
	log.Info("migrations ok", zap.String("dir", migDir))

	rdb := buildRedis(cfg.RedisURL)
	defer func() { _ = rdb.Close() }()

	chainClient, err := contracts.DialWithFallback(rootCtx, cfg.RPCPrimary, cfg.RPCFallback, cfg.ChainID, contracts.Addresses{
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

	signerKey, err := buildSigner(rootCtx, cfg, log)
	if err != nil {
		log.Fatal("signer", zap.Error(err))
	}
	log.Info("policy signer ready", zap.String("address", signerKey.Address().Hex()))

	privy, err := middleware.NewPrivyAuth(rootCtx, cfg.PrivyJWKSURL, cfg.PrivyAppID)
	if err != nil {
		log.Fatal("privy", zap.Error(err))
	}
	alerter := monitoring.NewAlerter(cfg.SecurityWebhookURL, log)
	rateLimiter := middleware.NewRateLimiter(rdb)
	rateLimiter.SetProbeHandler(func(bucket, key string, count int) {
		if count < 10 {
			return
		}
		alerter.Notify(rootCtx, "P1", "Rate limit probe", fmt.Sprintf("%s %s hit %d times", bucket, key, count))
	})

	marketsStore := markets.NewStore(pool)
	loansStore := loans.NewStore(pool)
	portfolioSvc := portfolio.NewService(chainClient, marketsStore, pool, log)
	feeCfg := defaultFeeConfig()

	// Dynamic LTV engine + feature store powered by Predexy.
	featureStore := underwriting.NewFeatureStore(pool)
	ltvEngine := &underwriting.LTVEngine{
		BaseFloorLTVBPS: cfg.DynamicLTVBaseFloorBPS,
		BaseRiskLTVBPS:  cfg.DynamicLTVBaseRiskBPS,
	}
	predexyClient := marketsync.NewPredexyClient(cfg.PredexyBaseURL, cfg.PredexyAPIKey, log)
	featureSync := marketsync.NewFeatureSyncService(predexyClient, featureStore,
		time.Duration(cfg.FeatureSyncIntervalMinutes)*time.Minute, log)

	quotesSvc := quotes.NewService(pool, chainClient, signerKey, portfolioSvc, feeCfg, ltvEngine, featureStore, log)
	lendingPoolSvc := lendingpool.NewService(pool, chainClient)
	kalshiSvc := kalshi.NewService(pool, cfg.KalshiBaseURL, deriveKalshiKey(cfg), cfg.KalshiTimeoutMs)
	liquidationSvc := liquidation.NewService(pool, loansStore)

	// SSE realtime hub — shared between the reconciler (publishes events) and
	// the HTTP router (subscribes connected EventSource clients). Created
	// before the reconciler so the goroutine sees a non-nil hub.
	streamsHub := streams.NewHub()

	rec := reconciler.New(chainClient, loansStore, quotesSvc, lendingPoolSvc, liquidationSvc, log, uint64(cfg.BlockConfirmations))
	rec.SetHub(streamsHub)
	if os.Getenv("RECONCILER_DISABLED") == "1" {
		log.Info("reconciler disabled — set RECONCILER_DISABLED=0 to index chain events (saves RPC quota in local dev)")
	} else {
		go func() {
			if err := rec.Run(rootCtx); err != nil && !errors.Is(err, context.Canceled) {
				log.Error("reconciler exit", zap.Error(err))
			}
		}()
	}

	go runApyKeeper(rootCtx, lendingPoolSvc, log)

	// Predexy feature sync — refreshes market_features_cache for the LTV engine.
	go func() {
		if err := featureSync.Run(rootCtx); err != nil && !errors.Is(err, context.Canceled) {
			log.Error("feature sync exit", zap.Error(err))
		}
	}()

	// Drift monitor — re-prices residual + emits alerts on every active loan.
	driftFeed := drift.NewPredexyArbFeed(predexyClient, time.Duration(cfg.DriftFeedTTLSeconds)*time.Second)
	driftAlerter := drift.NewDBAlerter(pool, log)
	driftMon := drift.New(pool, driftFeed, driftAlerter,
		time.Duration(cfg.DriftBaseIntervalSeconds)*time.Second,
		time.Duration(cfg.DriftFastIntervalSeconds)*time.Second,
		log)
	go func() {
		if err := driftMon.Run(rootCtx); err != nil && !errors.Is(err, context.Canceled) {
			log.Error("drift monitor exit", zap.Error(err))
		}
	}()

	// Keeper hot wallet — backs the /admin/testnet/* admin endpoints that
	// drive the bad-debt liquidation lifecycle from the UI. Same env var as
	// the keeper binary (KEEPER_PRIVATE_KEY) so a single deployer holds
	// ADMIN_ROLE (setGracePeriod) + KEEPER_ROLE (markOverdue, openPlan,
	// finalize) on chain. On mainnet the testnet routes refuse to run; we
	// still load the wallet here for parity with the keeper binary but the
	// guard in admin_testnet.go blocks any actual tx.
	var keeperWallet *faucet.Wallet
	if keeperKey := os.Getenv("KEEPER_PRIVATE_KEY"); keeperKey != "" {
		kw, err := faucet.NewWallet(chainClient.Client, chainClient, keeperKey)
		if err != nil {
			log.Warn("keeper wallet build", zap.Error(err))
		} else {
			keeperWallet = kw
			log.Info("keeper wallet ready", zap.String("address", kw.Address().Hex()))
		}
	} else {
		log.Info("KEEPER_PRIVATE_KEY unset — /admin/testnet/* endpoints will return 503")
	}

	// Deployer hot wallet — testnet faucet, invite redeem, and borrower allowlist.
	// The deploy script grants BETA_OPS_ROLE to the deployer address. Invites and
	// borrowing never use KEEPER_PRIVATE_KEY — only the keeper/admin-testnet paths do.
	var deployerWallet *faucet.Wallet
	if cfg.DeployerPrivateKey != "" && cfg.ChainID != 137 {
		dw, err := faucet.NewWallet(chainClient.Client, chainClient, cfg.DeployerPrivateKey)
		if err != nil {
			log.Warn("deployer wallet build", zap.Error(err))
		} else {
			deployerWallet = dw
			log.Info("deployer wallet ready", zap.String("address", dw.Address().Hex()))
		}
	}

	// In-house testnet faucet — only wired when deployer wallet loaded.
	var faucetSvc *faucet.Service
	if deployerWallet != nil {
		fSvc, err := faucet.NewService(log, rdb, faucet.NewRepo(pool), marketsStore, deployerWallet, faucet.Config{
			PusdAddress:     cfg.MockPUSDAddress,
			UsdcAddress:     cfg.MockUSDCAddress,
			PusdAtomic:      cfg.FaucetPusdAtomic,
			UsdcAtomic:      cfg.FaucetUsdcAtomic,
			CtfYesAtomic:    cfg.FaucetCtfYesAtomic,
			CtfNoAtomic:     cfg.FaucetCtfNoAtomic,
			PolDripWei:      cfg.FaucetPolDripWei,
			PolMinTopupWei:  cfg.FaucetPolMinTopupWei,
			CooldownSeconds: cfg.FaucetCooldownSecs,
			PolDripDisabled: cfg.FaucetPolDripDisabled,
		})
		if err != nil {
			log.Warn("faucet service build", zap.Error(err))
		} else {
			faucetSvc = fSvc
			log.Info("faucet ready",
				zap.String("deployer", deployerWallet.Address().Hex()),
				zap.String("pusd", cfg.MockPUSDAddress),
				zap.String("usdc", cfg.MockUSDCAddress))
		}
	}

	var inviteSvc *invites.Service
	if cfg.InviteSigningKey != "" {
		var allowlist invites.AllowlistGate
		if deployerWallet != nil {
			allowlist = &invites.ChainAllowlist{Chain: chainClient, Wallet: deployerWallet}
			log.Info("borrower allowlist writer ready (deployer)",
				zap.String("address", deployerWallet.Address().Hex()),
			)
		} else if cfg.ChainID != 137 {
			log.Warn("borrower allowlist writer unavailable — set DEPLOYER_PRIVATE_KEY on testnet")
		}
		var inviteMailer invites.InviteMailer
		if cfg.ResendAPIKey != "" {
			mailer, err := invites.NewResendMailer(cfg.ResendAPIKey, cfg.ResendFromEmail, cfg.AppBaseURL)
			if err != nil {
				log.Warn("resend mailer disabled", zap.Error(err))
			} else {
				inviteMailer = mailer
				log.Info("invite emails enabled via resend")
			}
		}
		inviteSvc = invites.NewService(invites.NewStore(pool), cfg.InviteSigningKey, allowlist, inviteMailer)
		inviteSvc.SetCodeTTL(time.Duration(cfg.InviteCodeTTLHours) * time.Hour)
		inviteSvc.SetAdminWallets(cfg.AdminWalletAddresses)
		if synced, err := inviteSvc.SyncRedeemedBorrowers(rootCtx); err != nil {
			log.Warn("borrower allowlist backfill failed", zap.Error(err))
		} else if synced > 0 {
			log.Info("borrower allowlist backfill complete", zap.Int("synced", synced))
		}
		log.Info("private-beta invites enabled")
	} else {
		log.Warn("INVITE_SIGNING_KEY unset — invite redemption disabled")
	}

	go monitoring.NewVaultReconciler(pool, chainClient, alerter, log).Run(rootCtx)

	router := httpapi.Build(httpapi.Deps{
		Cfg:          cfg,
		Log:          log,
		DB:           pool,
		Redis:        rdb,
		Chain:        chainClient,
		Markets:      marketsStore,
		Portfolio:    portfolioSvc,
		Quotes:       quotesSvc,
		Loans:        loansStore,
		LendingPool:  lendingPoolSvc,
		Liquidation:  liquidationSvc,
		Kalshi:       kalshiSvc,
		PrivyAuth:    privy,
		PrivyDir:     middleware.NewPrivyDirectory(cfg.PrivyAppID, cfg.PrivyAppSecret),
		RateLimiter:  rateLimiter,
		Drift:        drift.NewStore(pool),
		FeatureStore: featureStore,
		Faucet:       faucetSvc,
		KeeperWallet: keeperWallet,
		UserProfiles: userprofile.NewStore(pool),
		Streams:      streamsHub,
		Invites:      inviteSvc,
	})

	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	go func() {
		log.Info("http listening", zap.String("addr", cfg.HTTPAddr))
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Error("http server", zap.Error(err))
			stop()
		}
	}()

	<-rootCtx.Done()
	log.Info("shutting down")
	shutCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutCtx); err != nil {
		log.Warn("http shutdown", zap.Error(err))
	}
}

func buildLogger() *zap.Logger {
	if os.Getenv("GO_ENV") == "development" {
		l, _ := zap.NewDevelopment()
		return l
	}
	l, _ := zap.NewProduction()
	return l
}

func buildRedis(url string) *redis.Client {
	opt, err := redis.ParseURL(url)
	if err != nil {
		opt = &redis.Options{Addr: "localhost:6379"}
	}
	return redis.NewClient(opt)
}

func buildSigner(ctx context.Context, cfg *config.Config, log *zap.Logger) (signer.SignerKey, error) {
	if cfg.KMSKeyID != "" {
		log.Info("using KMS signer", zap.String("keyId", cfg.KMSKeyID))
		return signer.NewKMSKey(ctx, cfg.KMSRegion, cfg.KMSKeyID)
	}
	if cfg.PolicySignerPrivateKey == "" {
		return nil, errors.New("policy signer key missing — set KMS_KEY_ID or POLICY_SIGNER_PRIVATE_KEY")
	}
	log.Warn("using LOCAL dev policy signer — never deploy this to production")
	return signer.NewLocalKey(cfg.PolicySignerPrivateKey)
}

// deriveKalshiKey returns a deterministic 32-byte AES key derived from the
// Privy app secret as a dev-only KEK. Production should switch to KMS envelope
// wrapping (kalshi.NewService(..., nil) and use real KMS in StoreAPIKey).
func deriveKalshiKey(cfg *config.Config) []byte {
	if len(cfg.PrivyAppSecret) >= 32 {
		return []byte(cfg.PrivyAppSecret)[:32]
	}
	return nil
}

func defaultFeeConfig() underwriting.FeeTierConfig {
	return underwriting.FeeTierConfig{
		Tiers: []underwriting.FeeTier{
			// Tier 1: floor share ≥ 80%, term ≤ 30d → 1.0%
			{MinFloorShareBps: 8000, MaxTermSeconds: 30 * 86400, FeeBps: 100},
			// Tier 2: floor share ≥ 40%, term ≤ 60d → 1.5%
			{MinFloorShareBps: 4000, MaxTermSeconds: 60 * 86400, FeeBps: 150},
			// Tier 3: else → 2.0%
			{MinFloorShareBps: 0, MaxTermSeconds: 365 * 86400, FeeBps: 200},
		},
		KalshiPremiumBps: 50, // +0.5%
	}
}

func resolveMigrationsDir() string {
	candidates := []string{
		"/app/migrations",
		"./migrations",
		"./services/api/migrations",
		"../migrations",
		"../../migrations",
	}
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			abs, _ := filepath.Abs(c)
			return abs
		}
	}
	return "./migrations"
}

func runApyKeeper(ctx context.Context, svc *lendingpool.Service, log *zap.Logger) {
	ticker := time.NewTicker(60 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := svc.AppendApyPoint(ctx); err != nil {
				log.Warn("apy point", zap.Error(err))
			}
		}
	}
}
