package invites

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/middleware"
	"github.com/revalon/api/pkg/httpx"
)

// Handler wires invite HTTP routes.
type Handler struct {
	Svc *Service
	Log *zap.Logger
}

func (h *Handler) Register(v1 *gin.RouterGroup, adminMiddleware ...gin.HandlerFunc) {
	if h == nil || h.Svc == nil {
		return
	}
	v1.POST("/invites/redeem", func(c *gin.Context) {
		var body RedeemInput
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", "invalid JSON body"))
			return
		}
		out, err := h.Svc.Redeem(c.Request.Context(), body)
		if err != nil {
			if h.Log != nil {
				h.Log.Warn("invite redeem denied",
					zap.String("reason", err.Error()),
					zap.String("wallet", strings.ToLower(strings.TrimSpace(body.WalletAddress))),
					zap.String("codeHash", hashInviteCode(body.Code)),
				)
			}
			httpx.AbortJSON(c, httpx.New(
				http.StatusBadRequest,
				"redeem_failed",
				"unable to redeem invite code",
			))
			return
		}
		c.JSON(http.StatusOK, out)
	})

	v1.POST("/invites/verify", func(c *gin.Context) {
		var body struct {
			Token string `json:"token"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", "invalid JSON body"))
			return
		}
		claims, err := h.Svc.VerifyAccessToken(strings.TrimSpace(body.Token))
		if err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusUnauthorized, "invalid_beta_token", "beta access token invalid or expired"))
			return
		}
		c.JSON(http.StatusOK, gin.H{"wallet": claims.Wallet, "exp": claims.Exp})
	})

	admin := v1.Group("/admin/invites", adminMiddleware...)
	admin.POST("", func(c *gin.Context) {
		var body CreateInput
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", "invalid JSON body"))
			return
		}
		if body.InvitedBy == "" {
			body.InvitedBy = middleware.AddressFrom(c)
		}
		rec, err := h.Svc.Create(c.Request.Context(), body)
		if err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "create_failed", err.Error()))
			return
		}
		c.JSON(http.StatusCreated, rec)
	})
	admin.GET("", func(c *gin.Context) {
		recs, err := h.Svc.store.ListRecent(c.Request.Context(), 100)
		if err != nil {
			httpx.AbortFromError(c, err, "list invites failed")
			return
		}
		if recs == nil {
			recs = []Record{}
		}
		c.JSON(http.StatusOK, gin.H{"invites": recs})
	})
}

func hashInviteCode(code string) string {
	normalized := strings.ToUpper(strings.TrimSpace(code))
	sum := sha256.Sum256([]byte(normalized))
	return hex.EncodeToString(sum[:8])
}
