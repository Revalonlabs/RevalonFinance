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
	Svc  *Service
	Log  *zap.Logger
	Auth *middleware.PrivyAuth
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
		// Keep app access working; repair chain allowlist when possible so
		// invite redeem + borrow stay in sync for this wallet.
		if err := h.Svc.EnsureBorrowerAllowlisted(c.Request.Context(), claims.Wallet); err != nil && h.Log != nil {
			h.Log.Warn("allowlist ensure on verify failed",
				zap.String("wallet", strings.ToLower(claims.Wallet)),
				zap.Error(err),
			)
		}
		c.JSON(http.StatusOK, gin.H{"wallet": claims.Wallet, "exp": claims.Exp})
	})

	if h.Auth != nil {
		v1.POST("/invites/restore", h.Auth.Required(), func(c *gin.Context) {
			var body struct {
				WalletAddress string `json:"walletAddress"`
			}
			if err := c.ShouldBindJSON(&body); err != nil {
				httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", "invalid JSON body"))
				return
			}
			wallet := strings.ToLower(strings.TrimSpace(body.WalletAddress))
			if !middleware.AddressMatches(c, wallet) {
				httpx.AbortJSON(c, httpx.New(http.StatusForbidden, "forbidden", "wallet does not belong to this account"))
				return
			}
			out, err := h.Svc.RestoreAccess(c.Request.Context(), wallet)
			if err != nil {
				if strings.Contains(err.Error(), "has not redeemed") {
					httpx.AbortJSON(c, httpx.New(
						http.StatusForbidden,
						"beta_not_allowlisted",
						"this wallet has not redeemed an invite yet",
					))
					return
				}
				httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "restore_failed", err.Error()))
				return
			}
			c.JSON(http.StatusOK, out)
		})
	}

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
	admin.POST("/bulk", func(c *gin.Context) {
		var body struct {
			Count int `json:"count"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", "invalid JSON body"))
			return
		}
		recs, err := h.Svc.CreateBulk(c.Request.Context(), body.Count, middleware.AddressFrom(c))
		if err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "create_failed", err.Error()))
			return
		}
		c.JSON(http.StatusCreated, gin.H{"invites": recs})
	})
	admin.POST("/:code/resend", func(c *gin.Context) {
		var body struct {
			Email string `json:"email"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", "invalid JSON body"))
			return
		}
		if err := h.Svc.Resend(c.Request.Context(), c.Param("code"), body.Email); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "resend_failed", err.Error()))
			return
		}
		c.JSON(http.StatusOK, gin.H{"ok": true})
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
		c.JSON(http.StatusOK, gin.H{"invites": recs, "emailEnabled": h.Svc.MailerEnabled()})
	})
}

func hashInviteCode(code string) string {
	normalized := strings.ToUpper(strings.TrimSpace(code))
	sum := sha256.Sum256([]byte(normalized))
	return hex.EncodeToString(sum[:8])
}
