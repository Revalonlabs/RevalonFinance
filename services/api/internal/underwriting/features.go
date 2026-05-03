package underwriting

import (
	"time"

	"github.com/shopspring/decimal"
)

// MarketFeatures holds every input the LTVEngine needs for one condition.
// Sourced exclusively from market_features_cache; never recomputed at quote time.
type MarketFeatures struct {
	ConditionID                string
	Platform                   string
	ImpliedProb                decimal.Decimal // 0.0 .. 1.0
	BidAskSpreadBPS            int64
	CrossPlatformDeviationBPS  int64
	ArbConfidence              string // "high"|"medium"|"low"|"none"
	Volume24hAtomic            int64
	TotalLiquidityAtomic       int64
	LiquidityTier              string // "high"|"medium"|"low"|"illiquid"
	DaysToExpiry               int
	ExpiryTS                   time.Time
	Category                   string // "sports"|"politics"|"crypto"|"finance"|"geopolitics"|"other"
	ResolutionObjectivity      string // "objective"|"subjective"|"unknown"
	ProbDistanceFrom50         decimal.Decimal
	FeaturesSnapshotID         int64 // FK → market_features_cache.id
	SnapshotAge                time.Duration
}

// IsStale tells the engine the cache row is too old to use for live quoting.
const featureMaxAge = 15 * time.Minute

func (f *MarketFeatures) IsStale() bool {
	return f.SnapshotAge > featureMaxAge
}

// LiquidityTierFromVolume classifies 24h USDC volume (atomic units) into a tier.
// Thresholds calibrated against the live markets feed (top: ~$39M, bottom: ~$3.5K).
func LiquidityTierFromVolume(volume24hAtomic int64) string {
	const (
		highThreshold = int64(1_000_000_000_000) // $1M
		medThreshold  = int64(10_000_000_000)    // $10K
		lowThreshold  = int64(1_000_000_000)     // $1K
	)
	switch {
	case volume24hAtomic >= highThreshold:
		return "high"
	case volume24hAtomic >= medThreshold:
		return "medium"
	case volume24hAtomic >= lowThreshold:
		return "low"
	default:
		return "illiquid"
	}
}
