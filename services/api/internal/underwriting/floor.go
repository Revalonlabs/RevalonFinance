package underwriting

import (
	"github.com/revalon/api/pkg/money"
)

// DecomposeLeg classifies one position leg into floor (merge-able pairs) and
// risk (directional residual valued at last price). Unsupported markets carry
// 0 floor + 0 risk — the entire notional is reported as Unsupported so the UI
// can show it but never lend against it.
func DecomposeLeg(leg PositionLeg) Decomposed {
	if !leg.IsAllowlisted {
		// Total notional approximated as |yes - no| × 1 USDC + 2 × min(yes, no) × 1 USDC
		// (both sides combined are worth at most yes+no USDC if everything resolves YES or NO).
		notional := leg.YesAtomic.Add(leg.NoAtomic)
		return Decomposed{
			Floor:        money.Zero(),
			Risk:         money.Zero(),
			Unsupported:  notional,
			ResidualSide: "NONE",
		}
	}

	yes := leg.YesAtomic
	no := leg.NoAtomic

	floor := money.Min(yes, no)              // 1 YES + 1 NO can be merged → 1 USDC
	residualSide := "NONE"
	residualQty := money.Zero()
	if yes.Cmp(no) > 0 {
		residualSide = "YES"
		residualQty = yes.Sub(no)
	} else if no.Cmp(yes) > 0 {
		residualSide = "NO"
		residualQty = no.Sub(yes)
	}

	// Risk valuation: residualQty (atomic contracts) × residualPrice (atomic USDC per contract).
	// Result is atomic^2; divide by 1e6 to return to atomic USDC.
	risk := money.Zero()
	if !residualQty.IsZero() && !leg.ResidualPriceAtomic.IsZero() {
		// risk = residualQty * residualPrice / 1e6
		bigQty := residualQty.BigInt()
		bigPrice := leg.ResidualPriceAtomic.BigInt()
		bigQty.Mul(bigQty, bigPrice)
		bigQty.Quo(bigQty, money.FromInt(1).BigInt()) // / 10^6
		risk = money.FromBigInt(bigQty)
	}

	return Decomposed{
		Floor:        floor,
		Risk:         risk,
		Unsupported:  money.Zero(),
		ResidualSide: residualSide,
	}
}

// DecomposePortfolio aggregates DecomposeLeg over a slice.
func DecomposePortfolio(legs []PositionLeg) Breakdown {
	floor := money.Zero()
	risk := money.Zero()
	unsupported := money.Zero()
	for _, leg := range legs {
		d := DecomposeLeg(leg)
		floor = floor.Add(d.Floor)
		risk = risk.Add(d.Risk)
		unsupported = unsupported.Add(d.Unsupported)
	}
	return Breakdown{Floor: floor, Risk: risk, Unsupported: unsupported}
}

// ComputeBorrowBase returns the maximum principal the policy will lend against
// the breakdown. Polymarket and Kalshi share the breakdown structure but use
// different LTVs — pass the right Policy bucket per source.
func ComputeBorrowBase(b Breakdown, p LTVParams) money.Atomic {
	floorAdv := b.Floor.MulBps(p.FloorBps)
	riskAdv := b.Risk.MulBps(p.RiskBps)
	return floorAdv.Add(riskAdv)
}

// FloorShareBps returns floor/(floor+risk) in bps. Returns 10_000 if both are 0.
func FloorShareBps(b Breakdown) int {
	denom := b.Floor.Add(b.Risk)
	if denom.IsZero() {
		return 10_000
	}
	return int(b.Floor.RatioBps(denom))
}

// LegLTV pairs a leg's per-condition floor/risk LTV (computed by LTVEngine).
// Used by ComputeBorrowBaseDynamic to apply per-condition LTV instead of one
// global rate.
type LegLTV struct {
	ConditionID string
	FloorBps    int64
	RiskBps     int64
}

// ComputeBorrowBaseDynamic walks legs once, decomposes them, and applies the
// per-condition LTV from `byCondition`. Falls back to `defaultLTV` for any
// leg whose condition is missing from the map.
//
// Returns the borrow base, the per-leg breakdown sum (for fee tier computation),
// and the effective weighted LTV (basis points) realised across the portfolio.
func ComputeBorrowBaseDynamic(
	legs []PositionLeg,
	byCondition map[string]LegLTV,
	defaultLTV LTVParams,
) (money.Atomic, Breakdown, int) {
	totalFloor := money.Zero()
	totalRisk := money.Zero()
	totalUnsupported := money.Zero()
	borrowBase := money.Zero()

	for _, leg := range legs {
		d := DecomposeLeg(leg)
		totalFloor = totalFloor.Add(d.Floor)
		totalRisk = totalRisk.Add(d.Risk)
		totalUnsupported = totalUnsupported.Add(d.Unsupported)

		ltv, ok := byCondition[leg.ConditionID]
		var fbps, rbps int64
		if ok {
			fbps, rbps = ltv.FloorBps, ltv.RiskBps
		} else {
			fbps, rbps = defaultLTV.FloorBps, defaultLTV.RiskBps
		}
		floorAdv := d.Floor.MulBps(fbps)
		riskAdv := d.Risk.MulBps(rbps)
		borrowBase = borrowBase.Add(floorAdv).Add(riskAdv)
	}

	bd := Breakdown{Floor: totalFloor, Risk: totalRisk, Unsupported: totalUnsupported}

	// Effective weighted LTV across the portfolio (for telemetry / display only).
	totalCollateral := totalFloor.Add(totalRisk)
	effectiveBPS := 0
	if !totalCollateral.IsZero() {
		effectiveBPS = int(borrowBase.RatioBps(totalCollateral))
	}
	return borrowBase, bd, effectiveBPS
}
