package lendingpool

import (
	"math/big"
	"testing"
)

func TestComputeLenderYield_rateUnchanged(t *testing.T) {
	rl := big.NewInt(5_010_000_000) // 5,010 rlUSDC
	rate := new(big.Int).Set(ratePrecision)
	netDep := big.NewInt(10_000_000) // only 10 USDC tracked in DB
	trackedRl := big.NewInt(10_000_000)

	cur, cost, yld := computeLenderYield(rl, rate, netDep, trackedRl)

	if cur.String() != "5010000000" {
		t.Fatalf("current value: got %s want 5010000000", cur)
	}
	if cost.String() != "5010000000" {
		t.Fatalf("cost basis: got %s want 5010000000 (scaled from tracked entry rate)", cost)
	}
	if yld.Sign() != 0 {
		t.Fatalf("yield: got %s want 0 when exchange rate unchanged", yld)
	}
}

func TestComputeLenderYield_rateAccrual(t *testing.T) {
	rl := big.NewInt(5_010_000_000)
	// (5_010 + 0.60) / 5_010 → rate bump ≈ 0.60/5010 × 1e18 in pool e18 math
	rateBump := new(big.Int).Quo(
		new(big.Int).Mul(big.NewInt(600_000), ratePrecision),
		rl,
	)
	rate := new(big.Int).Add(ratePrecision, rateBump)
	netDep := big.NewInt(5_010_000_000)
	trackedRl := big.NewInt(5_010_000_000)

	cur, cost, yld := computeLenderYield(rl, rate, netDep, trackedRl)

	if cost.String() != "5010000000" {
		t.Fatalf("cost basis: got %s", cost)
	}
	// Allow 1 atomic rounding from integer mulDiv on e18 rate.
	if yld.Cmp(big.NewInt(599_999)) < 0 || yld.Cmp(big.NewInt(600_001)) > 0 {
		t.Fatalf("yield: got %s want ~600000 (~0.60 USDC)", yld)
	}
	wantCur := new(big.Int).Add(cost, yld)
	if cur.Cmp(wantCur) != 0 {
		t.Fatalf("current: got %s want %s", cur, wantCur)
	}
}

func TestComputeLenderYield_smallDepositNoAccrual(t *testing.T) {
	rl := big.NewInt(10_000_000)
	rate := new(big.Int).Set(ratePrecision)
	netDep := big.NewInt(10_000_000)
	trackedRl := big.NewInt(10_000_000)

	_, _, yld := computeLenderYield(rl, rate, netDep, trackedRl)
	if yld.Sign() != 0 {
		t.Fatalf("yield: got %s want 0", yld)
	}
}

func TestComputeLenderYield_noTrackedMint(t *testing.T) {
	rl := big.NewInt(1_000_000_000)
	rate := new(big.Int).Set(ratePrecision)

	cur, cost, yld := computeLenderYield(rl, rate, big.NewInt(0), big.NewInt(0))
	if yld.Sign() != 0 {
		t.Fatalf("yield: got %s want 0 without deposit history", yld)
	}
	if cur.Cmp(cost) != 0 {
		t.Fatalf("current %s != cost %s without history", cur, cost)
	}
}
