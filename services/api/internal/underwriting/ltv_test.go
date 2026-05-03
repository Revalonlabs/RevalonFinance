package underwriting

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/shopspring/decimal"
)

// TestLTVEngine_PSGChampionsLeague mirrors the PSG market scenario in the spec
// (67.8% spread, ~0% prob, $113K vol, sports). Should land far below 85%.
func TestLTVEngine_PSGChampionsLeague(t *testing.T) {
	engine := &LTVEngine{BaseFloorLTVBPS: 8500, BaseRiskLTVBPS: 2500}
	features := MarketFeatures{
		DaysToExpiry:              31,
		ImpliedProb:               decimal.NewFromFloat(0.018),
		ProbDistanceFrom50:        decimal.NewFromFloat(0.482),
		BidAskSpreadBPS:           6780,
		CrossPlatformDeviationBPS: 6780,
		Volume24hAtomic:           113_500_000_000,
		LiquidityTier:             "medium",
		Category:                  "sports",
		ResolutionObjectivity:     "objective",
		SnapshotAge:               3 * time.Minute,
	}
	res, err := engine.ComputeDynamicLTV(context.Background(), features)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.FloorLTVBPS >= 7000 {
		t.Fatalf("PSG floor LTV expected < 7000 bps, got %d", res.FloorLTVBPS)
	}
	if res.HardCapApplied {
		t.Fatalf("PSG should not hit hard caps for the floor result, got %+v", res)
	}
}

// TestLTVEngine_FedRateDecision is the canonical "max LTV" scenario per the
// spec (objective, near-decided, high liquidity, tight spread, finance).
func TestLTVEngine_FedRateDecision(t *testing.T) {
	engine := &LTVEngine{BaseFloorLTVBPS: 8500, BaseRiskLTVBPS: 2500}
	features := MarketFeatures{
		DaysToExpiry:              3,
		ImpliedProb:               decimal.NewFromFloat(0.92),
		ProbDistanceFrom50:        decimal.NewFromFloat(0.42),
		BidAskSpreadBPS:           80,
		CrossPlatformDeviationBPS: 100,
		Volume24hAtomic:           5_000_000_000_000,
		LiquidityTier:             "high",
		Category:                  "finance",
		ResolutionObjectivity:     "objective",
		SnapshotAge:               1 * time.Minute,
	}
	res, err := engine.ComputeDynamicLTV(context.Background(), features)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.FloorLTVBPS < 8800 {
		t.Fatalf("Fed-decision floor LTV expected >= 8800, got %d", res.FloorLTVBPS)
	}
}

// TestLTVEngine_StaleFeatures_ReturnsError ensures we never quote against
// stale market data — quoting blocks if cache > 15 minutes.
func TestLTVEngine_StaleFeatures_ReturnsError(t *testing.T) {
	engine := &LTVEngine{BaseFloorLTVBPS: 8500, BaseRiskLTVBPS: 2500}
	features := MarketFeatures{SnapshotAge: 20 * time.Minute}
	_, err := engine.ComputeDynamicLTV(context.Background(), features)
	if err == nil {
		t.Fatalf("expected stale-features error, got nil")
	}
	if !strings.Contains(err.Error(), "stale") {
		t.Fatalf("expected error to mention 'stale', got %q", err.Error())
	}
}

// TestLTVEngine_HardCapMin ensures the floor cannot be driven below 60%.
func TestLTVEngine_HardCapMin(t *testing.T) {
	engine := &LTVEngine{BaseFloorLTVBPS: 8500, BaseRiskLTVBPS: 2500}
	features := MarketFeatures{
		DaysToExpiry:              200,
		ImpliedProb:               decimal.NewFromFloat(0.50),
		ProbDistanceFrom50:        decimal.NewFromFloat(0.0),
		BidAskSpreadBPS:           6000,
		CrossPlatformDeviationBPS: 4000,
		Volume24hAtomic:           500_000_000,
		LiquidityTier:             "illiquid",
		Category:                  "geopolitics",
		ResolutionObjectivity:     "subjective",
		SnapshotAge:               1 * time.Minute,
	}
	res, err := engine.ComputeDynamicLTV(context.Background(), features)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.FloorLTVBPS < HardMinFloorLTVBPS {
		t.Fatalf("floor must clamp at HardMinFloorLTVBPS=%d, got %d", HardMinFloorLTVBPS, res.FloorLTVBPS)
	}
	if !res.HardCapApplied {
		t.Fatalf("hardCapApplied should be true on a worst-case scenario, got %+v", res)
	}
}

// TestLTVEngine_FallbackResult never errors and always returns base rates.
func TestLTVEngine_FallbackResult(t *testing.T) {
	engine := &LTVEngine{BaseFloorLTVBPS: 8500, BaseRiskLTVBPS: 2500}
	res := engine.FallbackResult()
	if res.FloorLTVBPS != 8500 || res.RiskLTVBPS != 2500 {
		t.Fatalf("fallback should return base rates, got floor=%d risk=%d", res.FloorLTVBPS, res.RiskLTVBPS)
	}
	if !res.FallbackUsed {
		t.Fatalf("fallback flag must be true")
	}
}

// TestLiquidityTierFromVolume cross-checks the boundaries.
func TestLiquidityTierFromVolume(t *testing.T) {
	cases := []struct {
		vol  int64
		want string
	}{
		{2_000_000_000_000, "high"},
		{1_000_000_000_000, "high"},
		{500_000_000_000, "medium"},
		{10_000_000_000, "medium"},
		{2_000_000_000, "low"},
		{1_000_000_000, "low"},
		{500_000_000, "illiquid"},
	}
	for _, c := range cases {
		got := LiquidityTierFromVolume(c.vol)
		if got != c.want {
			t.Fatalf("vol=%d want=%s got=%s", c.vol, c.want, got)
		}
	}
}
