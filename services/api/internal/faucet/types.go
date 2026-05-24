// Package faucet implements the in-house testnet faucet that drips POL +
// pUSD + USDC + CTF positions to a connected wallet so beta testers can run
// the full Revalon flow without ever leaving the app.
//
// Flow:
//  1. Frontend calls POST /api/v1/faucet/claim
//  2. Privy auth required; address in body must equal JWT subject
//  3. Redis SETNX keyed by wallet+IP enforces a 24h cooldown
//  4. Service mints owner-only via MockPUSD / MockUSDC / MockCTF using the
//     deployer wallet, then sends a small POL drip if recipient is low.
//  5. Audit event + faucet_claims row inserted.
//
// On mainnet (chainId=137) the faucet is disabled — main.go skips wiring
// the package entirely if DEPLOYER_PRIVATE_KEY is empty.
package faucet

import (
	"context"
	"math/big"
	"time"

	"github.com/ethereum/go-ethereum/common"
)

// MarketStatus describes a single allowlisted market the user can claim
// CTF positions for from the faucet.
type MarketStatus struct {
	ConditionID string `json:"conditionId"`
	Title       string `json:"title"`
	YesTokenID  string `json:"yesTokenId"`
	NoTokenID   string `json:"noTokenId"`
	YesAtomic   string `json:"yesAtomic"`
	NoAtomic    string `json:"noAtomic"`
}

// StatusResponse is what GET /api/v1/faucet/status/:address returns.
type StatusResponse struct {
	Address           string         `json:"address"`
	CooldownUntil     int64          `json:"cooldownUntil"`   // unix seconds, 0 if none
	CooldownSeconds   int64          `json:"cooldownSeconds"` // remaining seconds
	LastClaimTs       int64          `json:"lastClaimTs"`     // unix seconds, 0 if never
	BalancePolWei     string         `json:"balancePolWei"`
	BalancePusdAtomic string         `json:"balancePusdAtomic"`
	BalanceUsdcAtomic string         `json:"balanceUsdcAtomic"`
	Markets           []MarketStatus `json:"markets"`
	Enabled           bool           `json:"enabled"`
	GasCovered        bool           `json:"gasCovered"`
}

// ClaimReceipt is what POST /api/v1/faucet/claim returns.
type ClaimReceipt struct {
	Address       string   `json:"address"`
	TxHashes      []string `json:"txHashes"`
	PusdAtomic    string   `json:"pusdAtomic"`
	UsdcAtomic    string   `json:"usdcAtomic"`
	PolWei        string   `json:"polWei"`
	PolDripped    bool     `json:"polDripped"`
	PolSkipReason string   `json:"polSkipReason,omitempty"`
	MarketsCount  int      `json:"marketsCount"`
	ClaimedAt     int64    `json:"claimedAt"`
	NextClaimAt   int64    `json:"nextClaimAt"`
}

// claimAmounts is the resolved set of testnet drip amounts for one claim.
type claimAmounts struct {
	pUSD        *big.Int
	usdc        *big.Int
	ctfYes      *big.Int
	ctfNo       *big.Int
	polDrip     *big.Int
	polMinTopup *big.Int
}

// hexAddr is a lower-cased 0x… string suitable for stable map keys.
func hexAddr(a common.Address) string { return a.Hex() }

// cooldownKey is the Redis key namespace used to prevent over-claiming.
//
// We deliberately use SET with NX + EX (vs INCR) because we want a hard
// 24h gate, not a token-bucket — repeated attempts during cooldown should
// extend nothing.
const (
	cooldownPrefix = "revalon:faucet:claim:"
)

func walletCooldownKey(wallet string) string { return cooldownPrefix + "wallet:" + wallet }
func ipCooldownKey(ip string) string         { return cooldownPrefix + "ip:" + ip }

// Helpers shared with tests.
func cooldownTTL(secs int64) time.Duration { return time.Duration(secs) * time.Second }

// nowFn is overridable for tests.
type nowFn func() time.Time

func defaultNow() time.Time { return time.Now().UTC() }

// safeBig parses a base-10 string, returning 0 on error.
func safeBig(s string) *big.Int {
	if s == "" {
		return new(big.Int)
	}
	n, ok := new(big.Int).SetString(s, 10)
	if !ok {
		return new(big.Int)
	}
	return n
}

// txnDeadline is the per-tx send budget.
func txnDeadline(parent context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(parent, 30*time.Second)
}
