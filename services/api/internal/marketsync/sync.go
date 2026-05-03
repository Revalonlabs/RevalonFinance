package marketsync

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/shopspring/decimal"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/underwriting"
)

// FeatureSyncService merges Predexy arbitrage + markets feeds into the local
// market_features_cache table at a fixed interval. Designed to fail soft —
// quotes fall through to base LTV when the cache is empty/stale, never crash.
type FeatureSyncService struct {
	client   *PredexyClient
	store    *underwriting.FeatureStore
	interval time.Duration
	log      *zap.Logger
}

// NewFeatureSyncService — interval defaults to 5 min if zero.
func NewFeatureSyncService(c *PredexyClient, s *underwriting.FeatureStore, interval time.Duration, log *zap.Logger) *FeatureSyncService {
	if interval <= 0 {
		interval = 5 * time.Minute
	}
	return &FeatureSyncService{client: c, store: s, interval: interval, log: log}
}

// Run is the goroutine loop. Returns only when ctx is cancelled.
func (s *FeatureSyncService) Run(ctx context.Context) error {
	if err := s.SyncOnce(ctx); err != nil {
		s.log.Warn("initial feature sync failed", zap.Error(err))
	}
	t := time.NewTicker(s.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
			if err := s.SyncOnce(ctx); err != nil && !errors.Is(err, context.Canceled) {
				s.log.Warn("feature sync tick failed", zap.Error(err))
			}
		}
	}
}

// SyncOnce performs a single fetch + merge cycle. Public so admin can trigger.
func (s *FeatureSyncService) SyncOnce(ctx context.Context) error {
	opps, stats, err := s.client.FetchArbitrageOpportunities(ctx)
	if err != nil {
		return fmt.Errorf("fetch arb: %w", err)
	}

	// Discover feed is best-effort — don't fail sync if it's down. Predexy's
	// /discover returns canonical questions keyed by `id` (== canonical_question_id).
	marketsByCID := make(map[string]PredexyMarket)
	if mks, err := s.client.FetchMarkets(ctx); err != nil {
		s.log.Warn("discover feed failed; continuing with arb only", zap.Error(err))
	} else {
		for _, m := range mks {
			marketsByCID[m.ID] = m
		}
	}

	batch := make([]underwriting.FeatureUpsert, 0, len(opps))
	for _, op := range opps {
		batch = append(batch, opportunityToUpsert(op, marketsByCID[op.CanonicalQuestionID]))
	}

	n, err := s.store.UpsertFeatures(ctx, batch)
	if err != nil {
		return fmt.Errorf("upsert features: %w", err)
	}
	avg := 0.0
	if stats != nil {
		avg = stats.AvgSpread
	}
	s.log.Info("feature sync ok",
		zap.Int("inserted", n),
		zap.Int("opportunities", len(opps)),
		zap.Int("markets", len(marketsByCID)),
		zap.Float64("avg_spread", avg),
	)
	return nil
}

// opportunityToUpsert is the field mapping. Keeping it in sync.go (not in the
// store) because it embodies Predexy semantics — atomic-unit conversion,
// cross-platform deviation interpretation, etc. The arb opportunity is the
// primary source; the discover entry only fills `category`/`end_time` when the
// opportunity itself omits them.
func opportunityToUpsert(op PredexyOpportunity, market PredexyMarket) underwriting.FeatureUpsert {
	yesAtomic := int64(op.BuyPrice * 1_000_000)
	noAtomic := int64((1.0 - op.BuyPrice) * 1_000_000)

	mid := (op.BuyPrice + op.SellPrice) / 2.0
	implied := decimal.NewFromFloat(mid)
	dist := implied.Sub(decimal.NewFromFloat(0.5)).Abs()

	vol24h := int64(op.Volume24h * 1_000_000)
	liquidity := int64(op.Liquidity * 1_000_000)
	tier := underwriting.LiquidityTierFromVolume(vol24h)

	cat := strings.ToLower(op.Category)
	if cat == "" {
		cat = strings.ToLower(market.Category)
	}
	if cat == "" {
		cat = "other"
	}

	platform := op.BuyPlatform.Slug
	if platform == "" && len(market.PlatformSlugs) > 0 {
		platform = market.PlatformSlugs[0]
	}
	if platform == "" {
		platform = "unknown"
	}
	if op.SellPlatform.Slug != "" && op.SellPlatform.Slug != platform {
		platform = op.BuyPlatform.Slug + "/" + op.SellPlatform.Slug
	}

	endTime := op.EndTime
	if endTime == "" {
		endTime = market.EndTime
	}
	expiry, days := parseExpiry(endTime)

	conf := strings.ToLower(op.Classification)
	switch conf {
	case "actionable":
		conf = "high"
	case "informational":
		conf = "medium"
	case "noise":
		conf = "low"
	}
	if conf == "" {
		conf = "none"
	}

	return underwriting.FeatureUpsert{
		ConditionID:               op.CanonicalQuestionID,
		Platform:                  platform,
		YesPriceAtomic:            yesAtomic,
		NoPriceAtomic:             noAtomic,
		BidAskSpreadBPS:           op.SpreadBPS,
		ImpliedProb:               implied,
		CrossPlatformDeviationBPS: op.SpreadBPS, // direct arb spread = xplatform deviation
		BestArbProfitPer100Atomic: int64(op.EstimatedProfit * 1_000_000),
		ArbConfidence:             conf,
		Volume24hAtomic:           vol24h,
		TotalLiquidityAtomic:      liquidity,
		Category:                  cat,
		ExpiryTS:                  expiry,
		DaysToExpiry:              days,
		ResolutionObjectivity:     "unknown", // not exposed by discover/arb feeds
		ProbDistanceFrom50:        dist,
		LiquidityTier:             tier,
		DataSource:                "predexy_api",
	}
}

// parseExpiry accepts both RFC3339 ("2026-07-01T04:00:00Z" — arb feed) and
// the "2006-01-02 15:04:05" form returned by /discover.
func parseExpiry(s string) (*time.Time, int) {
	if s == "" {
		return nil, -1
	}
	for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05"} {
		if t, err := time.Parse(layout, s); err == nil {
			days := int(time.Until(t).Hours() / 24)
			if days < 0 {
				days = 0
			}
			return &t, days
		}
	}
	return nil, -1
}
