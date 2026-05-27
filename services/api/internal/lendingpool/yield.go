package lendingpool

import "math/big"

// ratePrecision matches RelayLendingPool.RATE_PRECISION (1e18).
var ratePrecision = new(big.Int).Exp(big.NewInt(10), big.NewInt(18), nil)

// computeLenderYield derives current USDC value, cost basis, and yield from on-chain
// rlUSDC balance and the lender's tracked deposit history.
//
//	currentValue = rlBalance × currentRate / 1e18
//	avgDepositRate = netDeposited × 1e18 / trackedRlBalance  (when tracked > 0)
//	costBasis      = rlBalance × avgDepositRate / 1e18
//	yieldEarned    = currentValue − costBasis  (≥ 0)
//
// `indexerSynced` is FALSE when on-chain `rlBalance` disagrees with the
// indexer-tracked `trackedRlBalance` (i.e. some Deposited/Withdrawn event was
// missed and our deposit ledger is incomplete). In that case the cost-basis
// formula above multiplies the FULL on-chain balance by an avg-rate derived
// only from the small slice of deposits we *did* index — fabricating a number
// that looks correct but is wrong by exactly the un-indexed principal. To
// avoid lying to the user we return `costBasis = 0` and `yieldEarned = 0`
// when drift is detected; the UI should render those as "—" / "indexing" and
// surface a drift banner. `currentValue` is always trustworthy because it
// derives only from on-chain reads.
func computeLenderYield(
	rlBalance *big.Int,
	currentRateE18 *big.Int,
	netDeposited *big.Int,
	trackedRlBalance *big.Int,
) (currentValue, costBasis, yieldEarned *big.Int, indexerSynced bool) {
	currentValue = big.NewInt(0)
	costBasis = big.NewInt(0)
	yieldEarned = big.NewInt(0)
	indexerSynced = true

	if rlBalance == nil || rlBalance.Sign() <= 0 {
		return currentValue, costBasis, yieldEarned, indexerSynced
	}
	if currentRateE18 == nil || currentRateE18.Sign() <= 0 {
		currentRateE18 = new(big.Int).Set(ratePrecision)
	}

	currentValue = mulDiv(rlBalance, currentRateE18, ratePrecision)

	// Drift check. ApplyDeposit/ApplyWithdraw mirror chain mint/burn exactly,
	// so any non-zero gap means an event was missed (or applied twice). We
	// allow exactly 1 atomic unit of slack because chain reads and DB writes
	// are not strongly atomic in time — but anything larger is real drift.
	tracked := big.NewInt(0)
	if trackedRlBalance != nil {
		tracked = trackedRlBalance
	}
	diff := new(big.Int).Sub(rlBalance, tracked)
	diff.Abs(diff)
	if diff.Cmp(big.NewInt(1)) > 0 {
		indexerSynced = false
		// Leave costBasis & yieldEarned at zero — caller renders as "—".
		return currentValue, costBasis, yieldEarned, indexerSynced
	}

	avgRateE18 := new(big.Int).Set(currentRateE18)
	if tracked.Sign() > 0 && netDeposited != nil && netDeposited.Sign() > 0 {
		avgRateE18 = mulDiv(netDeposited, ratePrecision, tracked)
	}

	costBasis = mulDiv(rlBalance, avgRateE18, ratePrecision)
	yieldEarned = new(big.Int).Sub(currentValue, costBasis)
	if yieldEarned.Sign() < 0 {
		yieldEarned.SetInt64(0)
	}
	return currentValue, costBasis, yieldEarned, indexerSynced
}

func mulDiv(a, b, denom *big.Int) *big.Int {
	out := new(big.Int).Mul(a, b)
	return out.Quo(out, denom)
}
