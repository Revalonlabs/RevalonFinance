package middleware

import (
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/revalon/api/pkg/httpx"
)

// AdminAllowlist restricts /admin/* routes to configured wallet addresses.
// Comma-separated ADMIN_WALLET_ADDRESSES (lowercase 0x…). Empty list = deny all.
func AdminAllowlist(addresses []string) gin.HandlerFunc {
	allowed := make(map[string]struct{}, len(addresses))
	for _, a := range addresses {
		a = strings.ToLower(strings.TrimSpace(a))
		if a != "" {
			allowed[a] = struct{}{}
		}
	}
	return func(c *gin.Context) {
		if len(allowed) == 0 {
			httpx.AbortJSON(c, httpx.ErrForbidden)
			return
		}
		for _, addr := range WalletAddressesFrom(c) {
			if _, ok := allowed[strings.ToLower(addr)]; ok {
				c.Next()
				return
			}
		}
		httpx.AbortJSON(c, httpx.ErrForbidden)
		return
	}
}
