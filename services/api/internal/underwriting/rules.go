package underwriting

import "github.com/shopspring/decimal"

// Hard absolute bounds. Override every multiplier; mirror on-chain enforcement.
const (
	HardMaxFloorLTVBPS = 9000 // 90% ceiling
	HardMinFloorLTVBPS = 6000 // 60% floor
	HardMaxRiskLTVBPS  = 2500 // 25%
	HardMinRiskLTVBPS  = 1000 // 10%
)

// MultiplierResult captures every rule's contribution for the audit trail.
type MultiplierResult struct {
	Time        decimal.Decimal
	Probability decimal.Decimal
	Liquidity   decimal.Decimal
	Spread      decimal.Decimal
	XPlatform   decimal.Decimal
	Category    decimal.Decimal
	Objectivity decimal.Decimal
	Total       decimal.Decimal
}

// Each rule returns the new running multiplier and the contribution it applied.
// Contributions are stored verbatim in ltv_decisions for ML / audit later.

// ApplyTimeRule: shorter time to expiry = safer.
func ApplyTimeRule(days int, m decimal.Decimal) (decimal.Decimal, decimal.Decimal) {
	var delta float64
	switch {
	case days <= 1:
		delta = 0.05
	case days <= 3:
		delta = 0.04
	case days <= 7:
		delta = 0.02
	case days <= 14:
		delta = 0.00
	case days <= 30:
		delta = -0.02
	case days <= 60:
		delta = -0.05
	case days <= 90:
		delta = -0.08
	default:
		delta = -0.12
	}
	c := decimal.NewFromFloat(1.0 + delta)
	return m.Mul(c), c
}

// ApplyProbabilityRule: more decided markets = clearer floor recovery.
// dist50 = abs(impliedProb - 0.5). 0.0 = perfectly split, 0.5 = decided.
func ApplyProbabilityRule(dist50 decimal.Decimal, m decimal.Decimal) (decimal.Decimal, decimal.Decimal) {
	f, _ := dist50.Float64()
	var delta float64
	switch {
	case f >= 0.45:
		delta = 0.05
	case f >= 0.40:
		delta = 0.04
	case f >= 0.30:
		delta = 0.02
	case f >= 0.15:
		delta = 0.00
	case f >= 0.05:
		delta = -0.02
	default:
		delta = -0.04
	}
	c := decimal.NewFromFloat(1.0 + delta)
	return m.Mul(c), c
}

// ApplyLiquidityRule: thin markets are expensive to unwind residuals.
func ApplyLiquidityRule(tier string, m decimal.Decimal) (decimal.Decimal, decimal.Decimal) {
	deltas := map[string]float64{
		"high":     0.03,
		"medium":   0.00,
		"low":      -0.05,
		"illiquid": -0.10,
	}
	c := decimal.NewFromFloat(1.0 + deltas[tier])
	return m.Mul(c), c
}

// ApplySpreadRule: wide bid-ask = thin orderbook = expensive residual liquidation.
func ApplySpreadRule(spreadBPS int64, m decimal.Decimal) (decimal.Decimal, decimal.Decimal) {
	var delta float64
	switch {
	case spreadBPS <= 100:
		delta = 0.02
	case spreadBPS <= 300:
		delta = 0.00
	case spreadBPS <= 1000:
		delta = -0.03
	case spreadBPS <= 2000:
		delta = -0.05
	case spreadBPS <= 4000:
		delta = -0.08
	default:
		delta = -0.12
	}
	c := decimal.NewFromFloat(1.0 + delta)
	return m.Mul(c), c
}

// ApplyXPlatformRule: cross-platform price disagreement = unpriced uncertainty.
func ApplyXPlatformRule(deviationBPS int64, m decimal.Decimal) (decimal.Decimal, decimal.Decimal) {
	var delta float64
	switch {
	case deviationBPS <= 0:
		delta = 0.00
	case deviationBPS <= 200:
		delta = 0.01
	case deviationBPS <= 500:
		delta = 0.00
	case deviationBPS <= 1500:
		delta = -0.03
	case deviationBPS <= 3000:
		delta = -0.06
	default:
		delta = -0.10
	}
	c := decimal.NewFromFloat(1.0 + delta)
	return m.Mul(c), c
}

// ApplyCategoryRule: market type carries an inherent resolution-risk profile.
func ApplyCategoryRule(category string, m decimal.Decimal) (decimal.Decimal, decimal.Decimal) {
	deltas := map[string]float64{
		"sports":      0.02,
		"finance":     0.01,
		"crypto":      -0.03,
		"politics":    -0.02,
		"geopolitics": -0.04,
		"other":       0.00,
	}
	d, ok := deltas[category]
	if !ok {
		d = 0.00
	}
	c := decimal.NewFromFloat(1.0 + d)
	return m.Mul(c), c
}

// ApplyObjectivityRule: objective resolution criteria mean predictable oracles.
func ApplyObjectivityRule(objectivity string, m decimal.Decimal) (decimal.Decimal, decimal.Decimal) {
	deltas := map[string]float64{
		"objective":  0.02,
		"subjective": -0.05,
		"unknown":    -0.01,
	}
	d, ok := deltas[objectivity]
	if !ok {
		d = -0.01
	}
	c := decimal.NewFromFloat(1.0 + d)
	return m.Mul(c), c
}
