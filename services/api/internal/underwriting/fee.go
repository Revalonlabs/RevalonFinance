package underwriting

import (
	"github.com/revalon/api/pkg/money"
)

// ComputeFee resolves the origination fee for a given (principal, floorShare,
// term, isKalshi) and returns the fee atomic and the bps that were applied.
func ComputeFee(
	principal money.Atomic,
	floorShareBps int,
	termSeconds int64,
	isKalshi bool,
	cfg FeeTierConfig,
) (money.Atomic, int) {
	feeBps := 150 // safety default if no tiers match
	for _, t := range cfg.Tiers {
		if floorShareBps >= t.MinFloorShareBps && termSeconds <= t.MaxTermSeconds {
			feeBps = t.FeeBps
			break
		}
	}
	if isKalshi {
		feeBps += cfg.KalshiPremiumBps
	}
	fee := principal.MulBps(int64(feeBps))
	return fee, feeBps
}

// DebtAtMaturity returns principal + fee. We do not accrue interest mid-term
// in v1 — fee is fixed at origination and represents the entire borrower cost.
func DebtAtMaturity(principal, fee money.Atomic) money.Atomic {
	return principal.Add(fee)
}

// HealthFactor = (floor*ltvFloorBps + risk*ltvRiskBps) / outstandingDebt, scaled by 1e8.
// Returns the value as a money.Atomic with 8 implicit decimals (string serialised).
// The frontend renders it as a decimal.
func HealthFactor(b Breakdown, p LTVParams, outstanding money.Atomic) string {
	if outstanding.IsZero() {
		return "999999.00000000"
	}
	borrowBase := ComputeBorrowBase(b, p)
	if borrowBase.IsZero() {
		return "0.00000000"
	}
	// hf = borrowBase / outstanding
	dec := borrowBase.Decimal().Div(outstanding.Decimal())
	return dec.StringFixed(8)
}
