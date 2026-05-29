package middleware

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/revalon/api/pkg/httpx"
)

// AdminAllowlist restricts /admin/* routes to configured wallet addresses.
// Comma-separated ADMIN_WALLET_ADDRESSES (lowercase 0x…). Empty list = deny all.
//
// Authorisation matches against the wallet(s) linked to the caller's Privy
// user: first the addresses in the JWT claim (fast path), then — if those miss
// — the full linked-wallet set fetched from the Privy API (dir). The admin can
// therefore sign in with an embedded wallet OR an external wallet (MetaMask,
// Backpack, Rabby, …) and either is accepted, as long as it's linked to the
// Privy account on the admin allowlist.
//
// When devMode is true the denial response includes the authenticated vs.
// expected addresses so the mismatch is obvious during local/testnet work.
//
// dir (optional) is the Privy user directory used as an authoritative fallback:
// if the JWT-claim wallets don't match, we resolve the user's full linked-wallet
// set from Privy and re-check. This makes admin work whether the admin signs in
// with an embedded wallet OR an external wallet (MetaMask, Backpack, …).
func AdminAllowlist(addresses []string, log *zap.Logger, devMode bool, dir *PrivyDirectory) gin.HandlerFunc {
	allowed := make(map[string]struct{}, len(addresses))
	expected := make([]string, 0, len(addresses))
	for _, a := range addresses {
		a = strings.ToLower(strings.TrimSpace(a))
		if a != "" {
			allowed[a] = struct{}{}
			expected = append(expected, a)
		}
	}
	// firstMatch returns the first allowlisted address found, or "".
	firstMatch := func(addrs []string) string {
		for _, addr := range addrs {
			if _, ok := allowed[strings.ToLower(addr)]; ok {
				return addr
			}
		}
		return ""
	}
	return func(c *gin.Context) {
		seen := WalletAddressesFrom(c)
		if len(allowed) > 0 {
			if m := firstMatch(seen); m != "" {
				c.Next()
				return
			}
		}

		// Authoritative fallback: ask Privy for every wallet linked to this
		// user (embedded + external). Covers MetaMask/Backpack/etc. that the
		// access-token claim may not have surfaced.
		if len(allowed) > 0 && dir != nil {
			if linked, err := dir.LinkedWallets(c.Request.Context(), UserIDFrom(c)); err != nil {
				if log != nil {
					log.Warn("admin privy directory lookup failed", zap.Error(err))
				}
			} else {
				merged := mergeUnique(seen, linked)
				if m := firstMatch(merged); m != "" {
					// Enrich the context so downstream admin handlers (e.g.
					// invites, which stamp InvitedBy from AddressFrom) have a
					// valid wallet even when the access token carried none.
					c.Set(ctxWalletsKey, merged)
					if AddressFrom(c) == "" {
						c.Set(ctxAddrKey, m)
					}
					c.Next()
					return
				}
				seen = merged
			}
		}

		if log != nil {
			log.Warn("admin access denied",
				zap.Strings("authenticatedWallets", seen),
				zap.Strings("expectedAdminWallets", expected),
				zap.String("path", c.FullPath()),
			)
		}
		if devMode {
			msg := fmt.Sprintf(
				"not authorised — your Privy session wallet (%s) is not an admin wallet (%s). Sign in with / link the admin wallet.",
				orNone(seen), orNone(expected),
			)
			httpx.AbortJSON(c, httpx.New(http.StatusForbidden, "forbidden", msg))
			return
		}
		httpx.AbortJSON(c, httpx.ErrForbidden)
	}
}

func orNone(addrs []string) string {
	if len(addrs) == 0 {
		return "none"
	}
	return strings.Join(addrs, ", ")
}

// mergeUnique appends b's entries to a, skipping case-insensitive duplicates.
func mergeUnique(a, b []string) []string {
	seen := make(map[string]struct{}, len(a))
	for _, x := range a {
		seen[strings.ToLower(x)] = struct{}{}
	}
	for _, x := range b {
		k := strings.ToLower(x)
		if _, ok := seen[k]; ok {
			continue
		}
		seen[k] = struct{}{}
		a = append(a, x)
	}
	return a
}
