package underwriting

import (
	"crypto/sha256"
	"encoding/hex"
	"sort"
	"strings"
)

// HashSnapshot computes a deterministic identifier of a portfolio snapshot.
// It is used to detect snapshot drift between underwriting time and quote use,
// and to bind the off-chain quote to a specific portfolio observation.
//
// Algorithm:
//   1. Sort legs by conditionId.
//   2. Concatenate: address|source|policyVersion|leg1|leg2|...
//      where each leg is conditionId|yesQty|noQty|residualPrice|isAllowlisted.
//   3. SHA-256 → 32 bytes → hex with 0x prefix.
//
// SHA-256 (not keccak) is fine here because this digest is NEVER consumed
// on-chain. The on-chain bundle hash uses keccak256 via the LoanManager.
func HashSnapshot(address string, source PositionSource, policyVersion uint64, legs []PositionLeg) string {
	type k struct {
		cid string
		idx int
	}
	keys := make([]k, len(legs))
	for i, l := range legs {
		keys[i] = k{cid: strings.ToLower(l.ConditionID), idx: i}
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i].cid < keys[j].cid })

	var parts []string
	parts = append(parts, strings.ToLower(address), string(source))
	parts = append(parts, hexUint64(policyVersion))
	for _, kk := range keys {
		l := legs[kk.idx]
		allow := "0"
		if l.IsAllowlisted {
			allow = "1"
		}
		parts = append(parts,
			strings.ToLower(l.ConditionID),
			l.YesAtomic.AtomicString(),
			l.NoAtomic.AtomicString(),
			l.ResidualPriceAtomic.AtomicString(),
			allow,
		)
	}
	digest := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return "0x" + hex.EncodeToString(digest[:])
}

// HashBreakdown hashes the borrow-base view alone for cheap UI comparison.
func HashBreakdown(b Breakdown, ltv LTVParams) string {
	parts := []string{
		b.Floor.AtomicString(),
		b.Risk.AtomicString(),
		b.Unsupported.AtomicString(),
		hexInt64(ltv.FloorBps),
		hexInt64(ltv.RiskBps),
	}
	digest := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return "0x" + hex.EncodeToString(digest[:])
}

func hexUint64(u uint64) string {
	const hexdigits = "0123456789abcdef"
	if u == 0 {
		return "0"
	}
	var buf [16]byte
	i := len(buf)
	for u > 0 {
		i--
		buf[i] = hexdigits[u&0xF]
		u >>= 4
	}
	return string(buf[i:])
}

func hexInt64(v int64) string {
	if v < 0 {
		return "-" + hexUint64(uint64(-v))
	}
	return hexUint64(uint64(v))
}
