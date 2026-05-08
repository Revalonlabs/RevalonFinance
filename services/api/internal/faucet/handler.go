package faucet

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/revalon/api/internal/middleware"
	"github.com/revalon/api/pkg/httpx"
)

// Handler exposes the faucet HTTP endpoints. The package is wired into
// httpapi.Build via Register so we keep all route registration in one place.
type Handler struct{ svc *Service }

func NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }

// Register wires routes onto an /api/v1 router group.
//
// Routes:
//
//	GET  /faucet/markets             — public, lists allowlisted Polymarket markets
//	GET  /faucet/status/:address     — public, balances + cooldown for an address
//	POST /faucet/claim               — Privy auth; address in body must equal subject
//
// Privy auth + per-address rate-limit are layered onto /claim only; status +
// markets are intentionally public so the page can load before the user signs in.
func (h *Handler) Register(g *gin.RouterGroup, auth gin.HandlerFunc) {
	if h == nil || h.svc == nil {
		// Faucet is disabled (e.g. on mainnet) — register a friendly 404 so the
		// frontend can detect the absence of the route gracefully.
		g.Any("/faucet/*action", func(c *gin.Context) {
			c.JSON(http.StatusNotFound, gin.H{
				"error": gin.H{
					"code":    "faucet_disabled",
					"message": "faucet is not available on this environment",
				},
			})
		})
		return
	}

	g.GET("/faucet/markets", func(c *gin.Context) {
		out, err := h.svc.Markets(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "faucet markets failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{
			"markets":         out,
			"cooldownSeconds": h.svc.CooldownSeconds(),
			"pusdAddress":     h.svc.PusdAddress().Hex(),
			"usdcAddress":     h.svc.UsdcAddress().Hex(),
		})
	})

	g.GET("/faucet/status/:address", func(c *gin.Context) {
		addr := strings.ToLower(strings.TrimSpace(c.Param("address")))
		st, err := h.svc.Status(c.Request.Context(), addr, c.ClientIP())
		if err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_address", err.Error()))
			return
		}
		c.JSON(http.StatusOK, st)
	})

	// Claim is auth-required and per-address rate-limited via the cooldown
	// inside the service; we deliberately do NOT layer the IP-rate-limiter
	// middleware here because the service runs its own (longer) IP gate.
	g.POST("/faucet/claim", auth, func(c *gin.Context) {
		var body struct {
			Address string `json:"address"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		body.Address = strings.ToLower(strings.TrimSpace(body.Address))
		if body.Address == "" {
			httpx.AbortJSON(c, httpx.ErrBadRequest)
			return
		}

		// The requested wallet must be one of the wallets linked to the Privy
		// user. Users can sign in with MetaMask while also having an embedded or
		// smart wallet, so accepting only AddressFrom(c) incorrectly rejected
		// legitimate claims with 403 "not authorised".
		if !middleware.AddressMatches(c, body.Address) {
			httpx.AbortJSON(c, httpx.ErrForbidden)
			return
		}

		receipt, err := h.svc.Claim(c.Request.Context(), body.Address, c.ClientIP())
		if err != nil {
			var ce *ClaimError
			if errors.As(err, &ce) {
				c.AbortWithStatusJSON(ce.Status, gin.H{
					"error": gin.H{"code": ce.Code, "message": ce.Message},
				})
				return
			}
			httpx.AbortFromError(c, err, "faucet claim failed")
			return
		}
		c.JSON(http.StatusOK, receipt)
	})
}
