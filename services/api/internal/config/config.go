// Package config loads runtime configuration from environment variables.
package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/joho/godotenv"
)

// Config holds all runtime parameters.
type Config struct {
	GoEnv string

	HTTPAddr string

	ChainID            int64
	RPCPrimary         string
	RPCFallback        string
	BlockConfirmations int

	// Contract addresses (lowercased).
	ConditionalTokens   string
	SettlementAsset     string
	Vault               string
	PolicyRegistry      string
	LoanManager         string
	LiquidationExecutor string
	LendingPool         string

	PolicySignerAddress    string
	PolicySignerPrivateKey string // dev-only; production uses KMS

	KMSKeyID    string
	KMSRegion   string
	KalshiKeyID string

	PrivyAppID     string
	PrivyAppSecret string
	PrivyJWKSURL   string

	DatabaseURL          string
	DatabaseURLFallbacks []string // DATABASE_URL_FALLBACKS — comma-separated Neon rotation pool
	RedisURL             string

	KalshiBaseURL   string
	KalshiTimeoutMs int

	OZDefenderKey    string
	OZDefenderSecret string

	TreasuryAddress string

	AllowedOrigins []string

	// Private beta + admin hardening.
	InviteSigningKey     string
	AdminWalletAddresses []string
	SecurityWebhookURL   string
	BetaGateRequired     bool
	ResendAPIKey         string
	ResendFromEmail      string
	// Public app origin (e.g. https://app.revalonlabs.xyz) used to build
	// one-tap redeem links inside invite emails. Falls back to a code-only
	// email when unset.
	AppBaseURL string
	// How long a freshly minted invite code stays redeemable. Defaults to
	// 14 days so codes shared with investors/friends don't expire mid-week.
	InviteCodeTTLHours int

	// Predexy market-features feed.
	PredexyBaseURL             string
	PredexyAPIKey              string
	FeatureSyncIntervalMinutes int

	// Drift monitor.
	DriftBaseIntervalSeconds int
	DriftFastIntervalSeconds int
	DriftFeedTTLSeconds      int

	// Dynamic LTV base rates (default to policy values when unset).
	DynamicLTVBaseFloorBPS int
	DynamicLTVBaseRiskBPS  int

	// Testnet faucet wallet — owner of MockPUSD / MockUSDC / MockCTF on Amoy.
	// On mainnet the faucet is disabled; these stay empty.
	DeployerPrivateKey string
	DeployerAddress    string
	MockPUSDAddress    string
	MockUSDCAddress    string

	// Faucet drip amounts (overridable for tests).
	FaucetPusdAtomic     string // 1,000 pUSD = "1000000000"
	FaucetUsdcAtomic     string
	FaucetCtfYesAtomic   string // 120 YES = "120000000" (85% LTV × 120 floor ≥ 100 USDC min loan)
	FaucetCtfNoAtomic    string
	FaucetPolDripWei     string // 0.5 POL = "500000000000000000"
	FaucetPolMinTopupWei string // top-up only when balance < this
	FaucetCooldownSecs   int64  // 24h

	// Disable POL drip (e.g. when the deployer is low on funds).
	FaucetPolDripDisabled bool

	// Optional additive floors for /public/stats after a DB migration reset.
	// Lets the analytics page resume pre-outage traction numbers while the
	// reconciler catches up. New on-chain activity stacks on top.
	AnalyticsBaselineExtraLoans      int64
	AnalyticsBaselineExtraActive     int64
	AnalyticsBaselineExtraBorrowed   string // USDC atomic
	AnalyticsBaselineExtraBetaUsers  int64
	AnalyticsBaselineMinWaitlist     int64
	AnalyticsBaselineRepaymentBps    int64 // used when no closed loans indexed yet
}

// Load reads .env if present and constructs a Config. Returns an error if any
// required variable is missing for non-test environments.
func Load() (*Config, error) {
	_ = godotenv.Load("/app/.env")
	_ = godotenv.Load(".env")
	_ = godotenv.Load("../.env")
	_ = godotenv.Load("../../.env")

	cfg := &Config{
		GoEnv:    getenv("GO_ENV", "development"),
		HTTPAddr: getenv("HTTP_ADDR", ":8080"),

		ChainID:            mustInt64("CHAIN_ID", 80002),
		RPCPrimary:         os.Getenv("RPC_URL_PRIMARY"),
		RPCFallback:        os.Getenv("RPC_URL_FALLBACK"),
		BlockConfirmations: int(mustInt64("BLOCK_CONFIRMATIONS", 5)),

		ConditionalTokens:   strings.ToLower(os.Getenv("CTF_CONTRACT_ADDRESS")),
		SettlementAsset:     strings.ToLower(os.Getenv("SETTLEMENT_ASSET_ADDRESS")),
		Vault:               strings.ToLower(os.Getenv("VAULT_CONTRACT_ADDRESS")),
		PolicyRegistry:      strings.ToLower(os.Getenv("POLICY_REGISTRY_ADDRESS")),
		LoanManager:         strings.ToLower(os.Getenv("LOAN_MANAGER_ADDRESS")),
		LiquidationExecutor: strings.ToLower(os.Getenv("LIQUIDATION_EXECUTOR_ADDRESS")),
		LendingPool:         strings.ToLower(os.Getenv("LENDING_POOL_ADDRESS")),

		PolicySignerAddress:    strings.ToLower(os.Getenv("POLICY_SIGNER_ADDRESS")),
		PolicySignerPrivateKey: os.Getenv("POLICY_SIGNER_PRIVATE_KEY"),

		KMSKeyID:    os.Getenv("KMS_KEY_ID"),
		KMSRegion:   getenv("KMS_REGION", "us-east-1"),
		KalshiKeyID: os.Getenv("KALSHI_KEY_KMS_ID"),

		PrivyAppID:     os.Getenv("PRIVY_APP_ID"),
		PrivyAppSecret: os.Getenv("PRIVY_APP_SECRET"),
		PrivyJWKSURL:   getenv("PRIVY_JWKS_URL", ""),

		DatabaseURL:          os.Getenv("DATABASE_URL"),
		DatabaseURLFallbacks: split(os.Getenv("DATABASE_URL_FALLBACKS")),
		RedisURL:             getenv("REDIS_URL", "redis://localhost:6379"),

		KalshiBaseURL:   getenv("KALSHI_BASE_URL", "https://demo.kalshi.co"),
		KalshiTimeoutMs: int(mustInt64("KALSHI_TIMEOUT_MS", 10_000)),

		OZDefenderKey:    os.Getenv("OZ_DEFENDER_API_KEY"),
		OZDefenderSecret: os.Getenv("OZ_DEFENDER_API_SECRET"),

		TreasuryAddress: strings.ToLower(os.Getenv("PROTOCOL_TREASURY_ADDRESS")),

		AllowedOrigins: split(getenv("ALLOWED_ORIGINS", defaultAllowedOrigins(getenv("GO_ENV", "development")))),

		InviteSigningKey:     os.Getenv("INVITE_SIGNING_KEY"),
		AdminWalletAddresses: split(os.Getenv("ADMIN_WALLET_ADDRESSES")),
		SecurityWebhookURL:   os.Getenv("SECURITY_WEBHOOK_URL"),
		BetaGateRequired:     os.Getenv("BETA_GATE_REQUIRED") == "1",
		ResendAPIKey:         os.Getenv("RESEND_API_KEY"),
		ResendFromEmail:      os.Getenv("RESEND_FROM_EMAIL"),
		AppBaseURL:           strings.TrimRight(getenv("APP_BASE_URL", "https://app.revalonlabs.xyz"), "/"),
		InviteCodeTTLHours:   int(mustInt64("INVITE_CODE_TTL_HOURS", 14*24)),

		PredexyBaseURL:             getenv("PREDEXY_BASE_URL", "https://app.revalonlabs.xyz"),
		PredexyAPIKey:              os.Getenv("PREDEXY_API_KEY"),
		FeatureSyncIntervalMinutes: int(mustInt64("FEATURE_SYNC_INTERVAL_MINUTES", 5)),

		DriftBaseIntervalSeconds: int(mustInt64("DRIFT_BASE_INTERVAL_SECONDS", 300)),
		DriftFastIntervalSeconds: int(mustInt64("DRIFT_FAST_INTERVAL_SECONDS", 60)),
		DriftFeedTTLSeconds:      int(mustInt64("DRIFT_FEED_TTL_SECONDS", 60)),

		DynamicLTVBaseFloorBPS: int(mustInt64("DYNAMIC_LTV_BASE_FLOOR_BPS", 8500)),
		DynamicLTVBaseRiskBPS:  int(mustInt64("DYNAMIC_LTV_BASE_RISK_BPS", 2500)),

		DeployerPrivateKey: os.Getenv("DEPLOYER_PRIVATE_KEY"),
		DeployerAddress:    strings.ToLower(os.Getenv("DEPLOYER_ADDRESS")),
		MockPUSDAddress:    strings.ToLower(getenv("MOCK_PUSD_ADDRESS", os.Getenv("SETTLEMENT_ASSET_ADDRESS"))),
		MockUSDCAddress:    strings.ToLower(getenv("MOCK_USDC_ADDRESS", os.Getenv("KALSHI_DEPOSIT_TOKEN_ADDRESS"))),

		FaucetPusdAtomic:      getenv("FAUCET_PUSD_ATOMIC", "1000000000"),               // 1,000 pUSD (6dp)
		FaucetUsdcAtomic:      getenv("FAUCET_USDC_ATOMIC", "1000000000"),               // 1,000 USDC (6dp)
		FaucetCtfYesAtomic:    getenv("FAUCET_CTF_YES_ATOMIC", "120000000"),             // 120 YES (6dp) — one market ≥ 100 USDC borrow @ 85% floor LTV
		FaucetCtfNoAtomic:     getenv("FAUCET_CTF_NO_ATOMIC", "120000000"),              // 120 NO  (6dp)
		FaucetPolDripWei:      getenv("FAUCET_POL_DRIP_WEI", "500000000000000000"),      // 0.5 POL
		FaucetPolMinTopupWei:  getenv("FAUCET_POL_MIN_TOPUP_WEI", "100000000000000000"), // top-up only if < 0.1 POL
		FaucetCooldownSecs:    mustInt64("FAUCET_COOLDOWN_SECONDS", 24*60*60),
		FaucetPolDripDisabled: os.Getenv("FAUCET_POL_DISABLED") == "1",

		AnalyticsBaselineExtraLoans:     mustInt64("ANALYTICS_BASELINE_EXTRA_LOANS", 0),
		AnalyticsBaselineExtraActive:    mustInt64("ANALYTICS_BASELINE_EXTRA_ACTIVE", 0),
		AnalyticsBaselineExtraBorrowed:  os.Getenv("ANALYTICS_BASELINE_EXTRA_BORROWED_ATOMIC"),
		AnalyticsBaselineExtraBetaUsers: mustInt64("ANALYTICS_BASELINE_EXTRA_BETA_USERS", 0),
		AnalyticsBaselineMinWaitlist:    mustInt64("ANALYTICS_BASELINE_MIN_WAITLIST", 0),
		AnalyticsBaselineRepaymentBps:   mustInt64("ANALYTICS_BASELINE_REPAYMENT_BPS", 0),
	}

	if cfg.PrivyAppID != "" && cfg.PrivyJWKSURL == "" {
		cfg.PrivyJWKSURL = fmt.Sprintf("https://auth.privy.io/api/v1/apps/%s/jwks.json", cfg.PrivyAppID)
	}

	if cfg.RPCPrimary == "" {
		return nil, errors.New("config: RPC_URL_PRIMARY required")
	}
	if cfg.DatabaseURL == "" {
		return nil, errors.New("config: DATABASE_URL required")
	}
	if !cfg.IsDev() {
		if len(cfg.AdminWalletAddresses) == 0 {
			return nil, errors.New("config: ADMIN_WALLET_ADDRESSES required outside development")
		}
		if len(cfg.AllowedOrigins) == 0 {
			return nil, errors.New("config: ALLOWED_ORIGINS required outside development")
		}
		for _, origin := range cfg.AllowedOrigins {
			o := strings.ToLower(strings.TrimSpace(origin))
			if strings.Contains(o, "localhost") || strings.Contains(o, "127.0.0.1") {
				return nil, fmt.Errorf("config: ALLOWED_ORIGINS contains local origin in non-dev env: %s", origin)
			}
		}
	}
	if cfg.ResendAPIKey != "" && strings.TrimSpace(cfg.ResendFromEmail) == "" {
		return nil, errors.New("config: RESEND_FROM_EMAIL required when RESEND_API_KEY is set")
	}
	return cfg, nil
}

// IsDev reports whether GO_ENV is development or test.
func (c *Config) IsDev() bool {
	return c.GoEnv == "development" || c.GoEnv == "test"
}

// DatabaseURLs returns DATABASE_URL followed by any fallbacks, deduplicated.
// Used to rotate across multiple Neon free-tier projects when compute quota
// blocks the primary.
func (c *Config) DatabaseURLs() []string {
	seen := make(map[string]struct{}, 1+len(c.DatabaseURLFallbacks))
	out := make([]string, 0, 1+len(c.DatabaseURLFallbacks))
	for _, u := range append([]string{c.DatabaseURL}, c.DatabaseURLFallbacks...) {
		u = strings.TrimSpace(u)
		if u == "" {
			continue
		}
		if _, ok := seen[u]; ok {
			continue
		}
		seen[u] = struct{}{}
		out = append(out, u)
	}
	return out
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func mustInt64(key string, fallback int64) int64 {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return fallback
	}
	return n
}

func split(s string) []string {
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

func defaultAllowedOrigins(goEnv string) string {
	if goEnv == "development" || goEnv == "test" {
		return "http://localhost:3000,http://127.0.0.1:3000"
	}
	return ""
}
