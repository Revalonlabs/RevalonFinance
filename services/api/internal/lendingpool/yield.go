package lendingpool

import "math/big"

// ratePrecision matches RelayLendingPool.RATE_PRECISION (1e18).
var ratePrecision = new(big.Int).Exp(big.NewInt(10), big.NewInt(18), nil)

// computeLenderYield derives current USDC value, cost basis, and yield from on-chain
// rlUSDC balance and the lender's tracked deposit history.
//
//   currentValue = rlBalance × currentRate / 1e18
//   avgDepositRate = netDeposited × 1e18 / trackedRlMinted  (when tracked mint > 0)
//   costBasis      = rlBalance × avgDepositRate / 1e18
//   yieldEarned    = currentValue − costBasis  (≥ 0)
//
// When the exchange rate has not moved above the lender's average entry rate,
// yieldEarned is zero — even if rl balance exceeds tracked mint (e.g. untracked seed).
func computeLenderYield(
	rlBalance *big.Int,
	currentRateE18 *big.Int,
	netDeposited *big.Int,
	trackedRlMinted *big.Int,
) (currentValue, costBasis, yieldEarned *big.Int) {
	currentValue = big.NewInt(0)
	costBasis = big.NewInt(0)
	yieldEarned = big.NewInt(0)

	if rlBalance == nil || rlBalance.Sign() <= 0 {
		return currentValue, costBasis, yieldEarned
	}
	if currentRateE18 == nil || currentRateE18.Sign() <= 0 {
		currentRateE18 = new(big.Int).Set(ratePrecision)
	}

	currentValue = mulDiv(rlBalance, currentRateE18, ratePrecision)

	avgRateE18 := new(big.Int).Set(currentRateE18)
	if trackedRlMinted != nil && trackedRlMinted.Sign() > 0 &&
		netDeposited != nil && netDeposited.Sign() > 0 {
		avgRateE18 = mulDiv(netDeposited, ratePrecision, trackedRlMinted)
	}

	costBasis = mulDiv(rlBalance, avgRateE18, ratePrecision)
	yieldEarned = new(big.Int).Sub(currentValue, costBasis)
	if yieldEarned.Sign() < 0 {
		yieldEarned.SetInt64(0)
	}
	return currentValue, costBasis, yieldEarned
}

func mulDiv(a, b, denom *big.Int) *big.Int {
	out := new(big.Int).Mul(a, b)
	return out.Quo(out, denom)
}
