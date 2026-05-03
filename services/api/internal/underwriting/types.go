// Package underwriting holds the pure-math primitives that drive Revalon credit
// decisions: floor detection, borrow-base computation, fee tiering, and replay
// hashing. Functions in this package have NO database, network, or chain calls
// — they are deterministic and trivial to unit-test.
package underwriting

import (
	"github.com/revalon/api/pkg/money"
)

// PositionSource identifies where a YES/NO position lives.
type PositionSource string

const (
	SourcePolymarket PositionSource = "polymarket"
	SourceKalshi     PositionSource = "kalshi"
)

// PositionLeg is one (conditionId, YES qty, NO qty) view of a borrower's portfolio.
type PositionLeg struct {
	ConditionID   string
	YesTokenID    string // numeric string (uint256)
	NoTokenID     string
	YesAtomic     money.Atomic
	NoAtomic      money.Atomic
	Source        PositionSource
	IsAllowlisted bool
	// Last residual price in atomic USDC per contract for the residual side.
	// Must be 0..1_000_000.
	ResidualPriceAtomic money.Atomic
	UnsupportedReason   string
	MarketTitle         string
}

// Decomposed is the per-leg classification.
type Decomposed struct {
	Floor        money.Atomic
	Risk         money.Atomic
	Unsupported  money.Atomic
	ResidualSide string // "YES" | "NO" | "NONE"
}

// Breakdown sums the legs into the totals the API + UI consume.
type Breakdown struct {
	Floor         money.Atomic
	Risk          money.Atomic
	Unsupported   money.Atomic
	BorrowableNow money.Atomic
}

// LTVParams: bps applied to the floor & risk values for the bucket.
type LTVParams struct {
	FloorBps int64
	RiskBps  int64
}

// Policy parameters used by ComputeBorrowBase.
type Policy struct {
	Polymarket LTVParams
	Kalshi     LTVParams
}

// FeeTier — see RelayPolicyRegistry.feeTiers.
type FeeTier struct {
	MinFloorShareBps int
	MaxTermSeconds   int64
	FeeBps           int
}

// FeeTierConfig drives ComputeFee.
type FeeTierConfig struct {
	Tiers            []FeeTier
	KalshiPremiumBps int
}
