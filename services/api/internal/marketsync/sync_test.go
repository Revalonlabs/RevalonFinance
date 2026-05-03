package marketsync

import (
	"testing"
)

// Wire-shape regression: confirms that opportunityToUpsert correctly extracts
// the fields the LTV engine depends on (category, expiry days, liquidity tier,
// xplatform deviation) from a representative Predexy arbitrage opportunity.
func TestOpportunityToUpsert_HighVolumeSports(t *testing.T) {
	op := PredexyOpportunity{
		CanonicalQuestionID: "c22ec5b3",
		Category:            "Sports",
		EndTime:             "2026-07-01T04:00:00Z",
		BuyPrice:            0.55,
		SellPrice:           0.57,
		SpreadBPS:           120,
		Volume24h:           2_500_000.0, // $2.5M -> 2.5e12 atomic
		Liquidity:           500_000.0,
		EstimatedProfit:     12.5,
		Classification:      "actionable",
	}
	op.BuyPlatform.Slug = "polymarket"
	op.SellPlatform.Slug = "kalshi"

	mkt := PredexyMarket{
		ID:       "c22ec5b3",
		Category: "sports",
	}

	got := opportunityToUpsert(op, mkt)

	if got.ConditionID != "c22ec5b3" {
		t.Fatalf("conditionID: got %q", got.ConditionID)
	}
	if got.Platform != "polymarket/kalshi" {
		t.Fatalf("platform: got %q", got.Platform)
	}
	if got.Category != "sports" {
		t.Fatalf("category: got %q", got.Category)
	}
	if got.LiquidityTier != "high" {
		t.Fatalf("liquidityTier: expected high (vol > $1M), got %q", got.LiquidityTier)
	}
	if got.CrossPlatformDeviationBPS != 120 {
		t.Fatalf("xplatform: got %d", got.CrossPlatformDeviationBPS)
	}
	if got.ArbConfidence != "high" {
		t.Fatalf("arbConfidence: got %q", got.ArbConfidence)
	}
	if got.DaysToExpiry < 0 {
		t.Fatalf("daysToExpiry: expected >=0 from RFC3339 end_time, got %d", got.DaysToExpiry)
	}
}

func TestOpportunityToUpsert_FallsBackToDiscoverEndTime(t *testing.T) {
	op := PredexyOpportunity{
		CanonicalQuestionID: "abc",
		BuyPrice:            0.5,
		SellPrice:           0.5,
	}
	mkt := PredexyMarket{
		ID:       "abc",
		Category: "Pre-TGE",
		EndTime:  "2026-12-31 23:59:00", // discover-style timestamp
	}
	got := opportunityToUpsert(op, mkt)
	if got.Category != "pre-tge" {
		t.Fatalf("category lowering: got %q", got.Category)
	}
	if got.ExpiryTS == nil {
		t.Fatalf("expected discover end_time to parse, got nil")
	}
}
