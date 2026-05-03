package underwriting

import (
	"context"
	"fmt"

	"github.com/shopspring/decimal"
)

// LTVEngine is a stateless, dependency-free calculator. Construct once, share
// across goroutines. All inputs come in via MarketFeatures; no I/O inside.
type LTVEngine struct {
	BaseFloorLTVBPS int // policy default for Polymarket floor (e.g. 8500)
	BaseRiskLTVBPS  int // policy default for Polymarket risk  (e.g. 2500)
}

// LTVResult is the engine's output. Stored row-for-row in ltv_decisions.
type LTVResult struct {
	FloorLTVBPS       int
	RiskLTVBPS        int
	BaseFloorLTVBPS   int
	BaseRiskLTVBPS    int
	Multipliers       MultiplierResult
	HardCapApplied    bool
	FeatureSnapshotID int64
	ExplanationText   string
	FallbackUsed      bool // true if features were missing → base rates only
}

// ComputeDynamicLTV is the single entry point called per condition by the quote
// service. Pure function: no DB, no HTTP, no chain.
func (e *LTVEngine) ComputeDynamicLTV(ctx context.Context, f MarketFeatures) (*LTVResult, error) {
	if f.IsStale() {
		return nil, fmt.Errorf("ltv: feature snapshot stale (%v old) — refresh before quoting", f.SnapshotAge)
	}
	m := decimal.NewFromFloat(1.0)
	var res MultiplierResult

	m, res.Time = ApplyTimeRule(f.DaysToExpiry, m)
	m, res.Probability = ApplyProbabilityRule(f.ProbDistanceFrom50, m)
	m, res.Liquidity = ApplyLiquidityRule(f.LiquidityTier, m)
	m, res.Spread = ApplySpreadRule(f.BidAskSpreadBPS, m)
	m, res.XPlatform = ApplyXPlatformRule(f.CrossPlatformDeviationBPS, m)
	m, res.Category = ApplyCategoryRule(f.Category, m)
	m, res.Objectivity = ApplyObjectivityRule(f.ResolutionObjectivity, m)
	res.Total = m

	rawFloor := int(decimal.NewFromInt(int64(e.BaseFloorLTVBPS)).Mul(m).IntPart())
	rawRisk := int(decimal.NewFromInt(int64(e.BaseRiskLTVBPS)).Mul(m).IntPart())

	hardCap := false
	if rawFloor > HardMaxFloorLTVBPS {
		rawFloor = HardMaxFloorLTVBPS
		hardCap = true
	}
	if rawFloor < HardMinFloorLTVBPS {
		rawFloor = HardMinFloorLTVBPS
		hardCap = true
	}
	if rawRisk > HardMaxRiskLTVBPS {
		rawRisk = HardMaxRiskLTVBPS
		hardCap = true
	}
	if rawRisk < HardMinRiskLTVBPS {
		rawRisk = HardMinRiskLTVBPS
		hardCap = true
	}

	return &LTVResult{
		FloorLTVBPS:       rawFloor,
		RiskLTVBPS:        rawRisk,
		BaseFloorLTVBPS:   e.BaseFloorLTVBPS,
		BaseRiskLTVBPS:    e.BaseRiskLTVBPS,
		Multipliers:       res,
		HardCapApplied:    hardCap,
		FeatureSnapshotID: f.FeaturesSnapshotID,
		ExplanationText:   buildExplanation(f, rawFloor),
	}, nil
}

// FallbackResult builds an LTVResult when no feature snapshot exists for the
// condition. Uses base rates verbatim so quoting never blocks on missing data.
func (e *LTVEngine) FallbackResult() *LTVResult {
	one := decimal.NewFromFloat(1.0)
	return &LTVResult{
		FloorLTVBPS:     e.BaseFloorLTVBPS,
		RiskLTVBPS:      e.BaseRiskLTVBPS,
		BaseFloorLTVBPS: e.BaseFloorLTVBPS,
		BaseRiskLTVBPS:  e.BaseRiskLTVBPS,
		Multipliers: MultiplierResult{
			Time: one, Probability: one, Liquidity: one,
			Spread: one, XPlatform: one, Category: one, Objectivity: one,
			Total: one,
		},
		ExplanationText: "Floor LTV fallback to policy default (no market features available).",
		FallbackUsed:    true,
	}
}

func buildExplanation(f MarketFeatures, finalFloorBPS int) string {
	finalPct := float64(finalFloorBPS) / 100.0
	prob, _ := f.ImpliedProb.Mul(decimal.NewFromInt(100)).Float64()
	return fmt.Sprintf(
		"Floor LTV: %.1f%%. Drivers: %d days to expiry, %.0f%% implied prob, %s liquidity, %d bps spread, %s market, %s resolution.",
		finalPct, f.DaysToExpiry, prob, f.LiquidityTier, f.BidAskSpreadBPS, f.Category, f.ResolutionObjectivity,
	)
}
