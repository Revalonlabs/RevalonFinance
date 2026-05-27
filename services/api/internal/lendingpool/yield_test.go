package lendingpool

import (
	"math/big"
	"testing"
)

// Regression: when chain rlBalance (5,010) >> indexed trackedRlBalance (10),
// computeLenderYield used to fabricate a cost basis of 5,010 USDC by applying
// the avg-deposit-rate from the indexed slice to the full on-chain balance —
// hiding the indexer-drift bug behind a number that looked plausible. Now it
// must flag drift and return zero for cost / yield so the UI can render "—".
func TestComputeLenderYield_indexerDrift_doesNotFabricateCostBasis(t *testing.T) {
	rl := big.NewInt(5_010_000_000) // 5,010 rlUSDC actually held on chain
	rate := new(big.Int).Set(ratePrecision)
	netDep := big.NewInt(10_000_000) // only 10 USDC tracked in DB
	trackedRl := big.NewInt(10_000_000)

	cur, cost, yld, synced := computeLenderYield(rl, rate, netDep, trackedRl)

	if cur.String() != "5010000000" {
		t.Fatalf("current value: got %s want 5010000000 (always trustworthy — chain truth)", cur)
	}
	if cost.Sign() != 0 {
		t.Fatalf("cost basis: got %s want 0 when drift detected (UI renders as '—')", cost)
	}
	if yld.Sign() != 0 {
		t.Fatalf("yield: got %s want 0 when drift detected", yld)
	}
	if synced {
		t.Fatalf("indexerSynced: got true want false (chain=5,010 vs DB=10 is drift)")
	}
}

// When the indexer is fully caught up (chain == DB) and rate hasn't moved,
// cost basis equals current value and yield is exactly zero.
func TestComputeLenderYield_inSync_rateUnchanged(t *testing.T) {
	rl := big.NewInt(5_010_000_000)
	rate := new(big.Int).Set(ratePrecision)
	netDep := big.NewInt(5_010_000_000) // all deposits indexed
	trackedRl := big.NewInt(5_010_000_000)

	cur, cost, yld, synced := computeLenderYield(rl, rate, netDep, trackedRl)
	if !synced {
		t.Fatalf("indexerSynced: got false want true (chain == DB)")
	}
	if cur.String() != "5010000000" || cost.String() != "5010000000" {
		t.Fatalf("cur=%s cost=%s; both want 5010000000", cur, cost)
	}
	if yld.Sign() != 0 {
		t.Fatalf("yield: got %s want 0 when exchange rate unchanged", yld)
	}
}

func TestComputeLenderYield_inSync_rateAccrual(t *testing.T) {
	rl := big.NewInt(5_010_000_000)
	rateBump := new(big.Int).Quo(
		new(big.Int).Mul(big.NewInt(600_000), ratePrecision),
		rl,
	)
	rate := new(big.Int).Add(ratePrecision, rateBump)
	netDep := big.NewInt(5_010_000_000)
	trackedRl := big.NewInt(5_010_000_000)

	cur, cost, yld, synced := computeLenderYield(rl, rate, netDep, trackedRl)
	if !synced {
		t.Fatalf("indexerSynced: got false want true (chain == DB)")
	}
	if cost.String() != "5010000000" {
		t.Fatalf("cost basis: got %s", cost)
	}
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

	_, _, yld, synced := computeLenderYield(rl, rate, netDep, trackedRl)
	if !synced {
		t.Fatalf("indexerSynced: got false want true")
	}
	if yld.Sign() != 0 {
		t.Fatalf("yield: got %s want 0", yld)
	}
}

// New lender with no indexed deposits yet — drift is technically detected
// (chain has rl, DB has nothing), and we must not invent yield.
func TestComputeLenderYield_emptyLedger_isTreatedAsDrift(t *testing.T) {
	rl := big.NewInt(1_000_000_000)
	rate := new(big.Int).Set(ratePrecision)

	cur, cost, yld, synced := computeLenderYield(rl, rate, big.NewInt(0), big.NewInt(0))
	if synced {
		t.Fatalf("indexerSynced: got true want false (chain has 1,000 rl, DB has 0)")
	}
	if cost.Sign() != 0 || yld.Sign() != 0 {
		t.Fatalf("cost=%s yield=%s; both want 0", cost, yld)
	}
	if cur.String() != "1000000000" {
		t.Fatalf("current value: got %s want 1000000000", cur)
	}
}

// Zero rl balance is a legit state (lender withdrew everything). Not drift.
func TestComputeLenderYield_zeroBalance(t *testing.T) {
	cur, cost, yld, synced := computeLenderYield(big.NewInt(0), ratePrecision, big.NewInt(0), big.NewInt(0))
	if !synced {
		t.Fatalf("indexerSynced: got false want true (both zero)")
	}
	if cur.Sign() != 0 || cost.Sign() != 0 || yld.Sign() != 0 {
		t.Fatalf("all should be zero; got cur=%s cost=%s yld=%s", cur, cost, yld)
	}
}

// One-atomic-unit difference is allowed (mulDiv rounding); not flagged as drift.
func TestComputeLenderYield_oneAtomicSlack(t *testing.T) {
	rl := big.NewInt(5_010_000_001)
	rate := new(big.Int).Set(ratePrecision)
	netDep := big.NewInt(5_010_000_000)
	trackedRl := big.NewInt(5_010_000_000)

	_, _, _, synced := computeLenderYield(rl, rate, netDep, trackedRl)
	if !synced {
		t.Fatalf("indexerSynced: got false want true (1-atomic slack allowed)")
	}
}
