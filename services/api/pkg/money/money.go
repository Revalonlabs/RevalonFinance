// Package money provides USDC-atomic-units arithmetic for the Revalon backend.
//
// USDC has 6 decimals. All money values flowing through the API and database
// are stored as 6-decimal atomic units (BIGINT in Postgres, decimal.Decimal in
// Go). The shared TypeScript layer mirrors this as `AtomicAmount` (string).
//
// NEVER use float64 or untyped int for money. Use the Atomic type below.
package money

import (
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/shopspring/decimal"
)

// Decimals — fixed at 6 to match USDC (and pUSD which is 1:1 USDC).
const Decimals = 6

// Atomic represents an integer count of 6-decimal USDC units.
type Atomic struct {
	v *big.Int
}

// Zero is the additive identity.
func Zero() Atomic { return Atomic{v: new(big.Int)} }

// FromInt constructs an Atomic from a whole-USDC value (e.g. FromInt(100) = $100.000000).
func FromInt(usdc int64) Atomic {
	v := new(big.Int).SetInt64(usdc)
	v.Mul(v, scale())
	return Atomic{v: v}
}

// FromAtomicString parses a base-10 atomic string (the wire format).
func FromAtomicString(s string) (Atomic, error) {
	if s == "" {
		return Atomic{}, errors.New("money: empty atomic string")
	}
	v, ok := new(big.Int).SetString(s, 10)
	if !ok {
		return Atomic{}, fmt.Errorf("money: invalid atomic string: %q", s)
	}
	return Atomic{v: v}, nil
}

// MustFromAtomicString panics on parse error. Use only with hard-coded literals.
func MustFromAtomicString(s string) Atomic {
	a, err := FromAtomicString(s)
	if err != nil {
		panic(err)
	}
	return a
}

// FromBigInt copies the provided big.Int.
func FromBigInt(b *big.Int) Atomic {
	if b == nil {
		return Zero()
	}
	return Atomic{v: new(big.Int).Set(b)}
}

// FromDecimal converts a decimal.Decimal (USDC, not atomic) to Atomic units.
// Excess precision past 6 decimals is truncated toward zero.
func FromDecimal(d decimal.Decimal) Atomic {
	scaled := d.Mul(decimal.New(1, int32(Decimals))).Truncate(0)
	return Atomic{v: new(big.Int).Set(scaled.BigInt())}
}

// FromHumanString parses a human-readable USDC string like "12.34".
func FromHumanString(s string) (Atomic, error) {
	d, err := decimal.NewFromString(strings.TrimSpace(s))
	if err != nil {
		return Atomic{}, fmt.Errorf("money: %w", err)
	}
	return FromDecimal(d), nil
}

// AtomicString returns the canonical wire representation (base-10 BIGINT).
func (a Atomic) AtomicString() string {
	if a.v == nil {
		return "0"
	}
	return a.v.String()
}

// BigInt returns a defensive copy.
func (a Atomic) BigInt() *big.Int {
	if a.v == nil {
		return new(big.Int)
	}
	return new(big.Int).Set(a.v)
}

// Decimal returns the value as decimal.Decimal in USDC (NOT atomic units).
func (a Atomic) Decimal() decimal.Decimal {
	if a.v == nil {
		return decimal.Zero
	}
	return decimal.NewFromBigInt(a.v, -int32(Decimals))
}

// HumanString returns "12.345678" (full 6-decimal precision).
func (a Atomic) HumanString() string {
	return a.Decimal().StringFixed(int32(Decimals))
}

// IsZero reports whether the value is exactly zero.
func (a Atomic) IsZero() bool { return a.v == nil || a.v.Sign() == 0 }

// IsNegative reports whether the value is < 0.
func (a Atomic) IsNegative() bool { return a.v != nil && a.v.Sign() < 0 }

// Cmp returns -1, 0, +1 like big.Int.Cmp.
func (a Atomic) Cmp(b Atomic) int {
	return a.bi().Cmp(b.bi())
}

// Equal reports whether a == b.
func (a Atomic) Equal(b Atomic) bool { return a.Cmp(b) == 0 }

// Add returns a + b.
func (a Atomic) Add(b Atomic) Atomic {
	return Atomic{v: new(big.Int).Add(a.bi(), b.bi())}
}

// Sub returns a - b.
func (a Atomic) Sub(b Atomic) Atomic {
	return Atomic{v: new(big.Int).Sub(a.bi(), b.bi())}
}

// MulBps returns a * bps / 10_000, rounded toward zero.
func (a Atomic) MulBps(bps int64) Atomic {
	if bps == 0 {
		return Zero()
	}
	r := new(big.Int).Mul(a.bi(), big.NewInt(bps))
	r.Quo(r, big.NewInt(10_000))
	return Atomic{v: r}
}

// RatioBps returns floor(a * 10_000 / b), or 0 if b == 0.
func (a Atomic) RatioBps(b Atomic) int64 {
	if b.IsZero() {
		return 0
	}
	r := new(big.Int).Mul(a.bi(), big.NewInt(10_000))
	r.Quo(r, b.bi())
	if !r.IsInt64() {
		return 0
	}
	return r.Int64()
}

// Min / Max helpers.
func Min(a, b Atomic) Atomic {
	if a.Cmp(b) <= 0 {
		return a
	}
	return b
}

func Max(a, b Atomic) Atomic {
	if a.Cmp(b) >= 0 {
		return a
	}
	return b
}

// MarshalJSON: emits the atomic string (always quoted to preserve precision in
// JS). e.g. "85000000".
func (a Atomic) MarshalJSON() ([]byte, error) {
	return []byte("\"" + a.AtomicString() + "\""), nil
}

// UnmarshalJSON: accepts both quoted strings and raw numbers (for forgiveness).
func (a *Atomic) UnmarshalJSON(b []byte) error {
	s := strings.Trim(strings.TrimSpace(string(b)), "\"")
	if s == "" || s == "null" {
		a.v = new(big.Int)
		return nil
	}
	v, ok := new(big.Int).SetString(s, 10)
	if !ok {
		return fmt.Errorf("money: invalid atomic JSON: %s", string(b))
	}
	a.v = v
	return nil
}

func (a Atomic) String() string { return a.AtomicString() }

func (a Atomic) bi() *big.Int {
	if a.v == nil {
		return new(big.Int)
	}
	return a.v
}

func scale() *big.Int {
	return new(big.Int).SetInt64(1_000_000) // 10^6
}
