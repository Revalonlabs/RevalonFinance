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

	ChainID         int64
	RPCPrimary      string
	RPCFallback     string
	BlockConfirmations int

	// Contract addresses (lowercased).
	ConditionalTokens     string
	SettlementAsset       string
	Vault                 string
	PolicyRegistry        string
	LoanManager           string
	LiquidationExecutor   string
	LendingPool           string

	PolicySignerAddress    string
	PolicySignerPrivateKey string // dev-only; production uses KMS

	KMSKeyID    string
	KMSRegion   string
	KalshiKeyID string

	PrivyAppID    string
	PrivyAppSecret string
	PrivyJWKSURL  string

	DatabaseURL string
	RedisURL    string

	KalshiBaseURL   string
	KalshiTimeoutMs int

	OZDefenderKey    string
	OZDefenderSecret string

	TreasuryAddress string

	AllowedOrigins []string

	// Predexy market-features feed.
	PredexyBaseURL              string
	PredexyAPIKey               string
	FeatureSyncIntervalMinutes  int

	// Drift monitor.
	DriftBaseIntervalSeconds int
	DriftFastIntervalSeconds int
	DriftFeedTTLSeconds      int

	// Dynamic LTV base rates (default to policy values when unset).
	DynamicLTVBaseFloorBPS int
	DynamicLTVBaseRiskBPS  int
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

		DatabaseURL: os.Getenv("DATABASE_URL"),
		RedisURL:    getenv("REDIS_URL", "redis://localhost:6379"),

		KalshiBaseURL:   getenv("KALSHI_BASE_URL", "https://demo.kalshi.co"),
		KalshiTimeoutMs: int(mustInt64("KALSHI_TIMEOUT_MS", 10_000)),

		OZDefenderKey:    os.Getenv("OZ_DEFENDER_API_KEY"),
		OZDefenderSecret: os.Getenv("OZ_DEFENDER_API_SECRET"),

		TreasuryAddress: strings.ToLower(os.Getenv("PROTOCOL_TREASURY_ADDRESS")),

		AllowedOrigins: split(getenv("ALLOWED_ORIGINS", "http://localhost:3000")),

		PredexyBaseURL:             getenv("PREDEXY_BASE_URL", "https://app.revalonlabs.xyz"),
		PredexyAPIKey:              os.Getenv("PREDEXY_API_KEY"),
		FeatureSyncIntervalMinutes: int(mustInt64("FEATURE_SYNC_INTERVAL_MINUTES", 5)),

		DriftBaseIntervalSeconds: int(mustInt64("DRIFT_BASE_INTERVAL_SECONDS", 300)),
		DriftFastIntervalSeconds: int(mustInt64("DRIFT_FAST_INTERVAL_SECONDS", 60)),
		DriftFeedTTLSeconds:      int(mustInt64("DRIFT_FEED_TTL_SECONDS", 60)),

		DynamicLTVBaseFloorBPS: int(mustInt64("DYNAMIC_LTV_BASE_FLOOR_BPS", 8500)),
		DynamicLTVBaseRiskBPS:  int(mustInt64("DYNAMIC_LTV_BASE_RISK_BPS", 2500)),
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
	return cfg, nil
}

// IsDev reports whether GO_ENV is development or test.
func (c *Config) IsDev() bool {
	return c.GoEnv == "development" || c.GoEnv == "test"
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
