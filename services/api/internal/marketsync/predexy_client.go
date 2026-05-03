// Package marketsync calls the Predexy public arbitrage / discover endpoints
// and refreshes Revalon's market_features_cache table that the LTVEngine and
// DriftMonitor consume.
//
// Predexy auth: per integration spec, the public REST endpoints are accessed
// without an API key from our backend. If PREDEXY_API_KEY is set we still send
// it as X-API-Key (lets us flip to authenticated tier without code changes).
package marketsync

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"go.uber.org/zap"
)

const (
	defaultBaseURL          = "https://app.revalonlabs.xyz"
	arbEndpoint             = "/api/v1/arbitrage/opportunities"
	discoverEndpoint        = "/api/v1/discover"
	defaultRequestTimeoutMs = 10_000
)

// PredexyClient is a thin REST wrapper. Constructed once at boot, shared.
type PredexyClient struct {
	httpClient *http.Client
	apiKey     string
	baseURL    string
	log        *zap.Logger
}

// NewPredexyClient builds a client with sensible defaults. Pass empty apiKey
// to call the public/no-auth endpoints (per Revalon integration note).
func NewPredexyClient(baseURL, apiKey string, log *zap.Logger) *PredexyClient {
	if baseURL == "" {
		baseURL = defaultBaseURL
	}
	return &PredexyClient{
		httpClient: &http.Client{Timeout: time.Duration(defaultRequestTimeoutMs) * time.Millisecond},
		apiKey:     apiKey,
		baseURL:    baseURL,
		log:        log,
	}
}

// ───── Response types — exact wire shape Predexy returns. ────────────────────

type PredexyArbitrageResponse struct {
	Data struct {
		Opportunities []PredexyOpportunity `json:"opportunities"`
		Stats         PredexyStats         `json:"stats"`
	} `json:"data"`
	Meta struct {
		Count  int `json:"count"`
		Offset int `json:"offset"`
		Limit  int `json:"limit"`
	} `json:"meta"`
}

type PredexyOpportunity struct {
	ID                  string `json:"id"`
	CanonicalQuestionID string `json:"canonical_question_id"`
	QuestionTitle       string `json:"question_title"`
	Category            string `json:"category"`
	EndTime             string `json:"end_time"` // RFC3339 in arb response
	BuyPlatform         struct {
		Slug string `json:"slug"`
		Name string `json:"name"`
	} `json:"buy_platform"`
	SellPlatform struct {
		Slug string `json:"slug"`
		Name string `json:"name"`
	} `json:"sell_platform"`
	BuyPrice        float64 `json:"buy_price"`
	SellPrice       float64 `json:"sell_price"`
	SpreadBPS       int64   `json:"spread_bps"`
	NetSpread       float64 `json:"net_spread"`
	EstimatedProfit float64 `json:"estimated_profit"`
	ArbitrageScore  int     `json:"arbitrage_score"`
	Classification  string  `json:"classification"`
	Status          string  `json:"status"`
	Liquidity       float64 `json:"liquidity"`
	Volume24h       float64 `json:"volume24h"`
	RiskGateState   string  `json:"risk_gate_state"`
	Guarantee       string  `json:"guarantee"`
	DetectedAt      string  `json:"detected_at"`
	Fees            struct {
		BuyFee    float64 `json:"buy_fee"`
		SellFee   float64 `json:"sell_fee"`
		TotalFees float64 `json:"total_fees"`
	} `json:"fees"`
}

type PredexyStats struct {
	TotalOpportunities int     `json:"total_opportunities"`
	ActionableCount    int     `json:"actionable_count"`
	AvgSpread          float64 `json:"avg_spread"`
	MaxProfit          float64 `json:"max_profit"`
	ScannedQuestions   int     `json:"scanned_questions"`
	ScannedAt          string  `json:"scanned_at"`
}

// PredexyDiscoverResponse — discover feed (canonical questions, paginated).
// Live shape: {"data":[{...question...}], "meta":{"count":N}}
type PredexyDiscoverResponse struct {
	Data []PredexyMarket `json:"data"`
}

// PredexyMarket mirrors a single canonical-question row from /api/v1/discover.
// Predexy returns canonical questions here (not platform-specific markets), so
// `id` is the canonical_question_id and a `platform_slugs` array enumerates
// the platforms hosting markets for that question.
type PredexyMarket struct {
	ID              string   `json:"id"` // canonical_question_id
	Title           string   `json:"title"`
	Slug            string   `json:"slug"`
	Category        string   `json:"category"`
	EndTime         string   `json:"end_time"` // "2006-01-02 15:04:05" or RFC3339
	MarketCount     int      `json:"market_count"`
	PlatformSlugs   []string `json:"platform_slugs"`
	IndexPrice      float64  `json:"index_price"`
	BestBuyPrice    float64  `json:"best_buy_price"`
	BestBuyPlatform string   `json:"best_buy_platform"`
	SpreadBPS       int64    `json:"spread_bps"`
}

// FetchArbitrageOpportunities pulls every active arb opportunity (informational
// + actionable). Used by FeatureSyncService and DriftMonitor cache.
func (c *PredexyClient) FetchArbitrageOpportunities(ctx context.Context) ([]PredexyOpportunity, *PredexyStats, error) {
	url := fmt.Sprintf("%s%s?status=active&limit=200", c.baseURL, arbEndpoint)
	var out PredexyArbitrageResponse
	if err := c.do(ctx, url, &out); err != nil {
		return nil, nil, err
	}
	c.log.Debug("predexy arb fetch",
		zap.Int("opportunities", len(out.Data.Opportunities)),
		zap.Int("actionable", out.Data.Stats.ActionableCount),
		zap.String("scanned_at", out.Data.Stats.ScannedAt),
	)
	return out.Data.Opportunities, &out.Data.Stats, nil
}

// FetchMarkets pulls the discover feed (canonical question + category + expiry).
// Optional — sync service merges with arb opportunities; missing entries fall
// through with category="other" and unknown expiry.
func (c *PredexyClient) FetchMarkets(ctx context.Context) ([]PredexyMarket, error) {
	url := fmt.Sprintf("%s%s?limit=500", c.baseURL, discoverEndpoint)
	var out PredexyDiscoverResponse
	if err := c.do(ctx, url, &out); err != nil {
		return nil, err
	}
	c.log.Debug("predexy discover fetch", zap.Int("questions", len(out.Data)))
	return out.Data, nil
}

func (c *PredexyClient) do(ctx context.Context, url string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return fmt.Errorf("predexy: build request: %w", err)
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "revalon-api/1.0")
	if c.apiKey != "" {
		req.Header.Set("X-API-Key", c.apiKey)
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("predexy: http: %w", err)
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case 200:
		// fallthrough
	case 401, 403:
		return fmt.Errorf("predexy: unauthorized (status %d) — clear PREDEXY_API_KEY or rotate", resp.StatusCode)
	case 429:
		return fmt.Errorf("predexy: rate limited — backoff, check X-RateLimit-Reset")
	default:
		return fmt.Errorf("predexy: unexpected status %d for %s", resp.StatusCode, url)
	}
	if err := json.NewDecoder(resp.Body).Decode(dst); err != nil {
		return fmt.Errorf("predexy: decode %s: %w", url, err)
	}
	return nil
}
