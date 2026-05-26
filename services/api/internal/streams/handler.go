// Package streams: SSE HTTP handler.
//
// Frontend usage:
//
//	const es = new EventSource(`/api/v1/streams/loans?address=${addr}&token=${jwt}`)
//	es.addEventListener('loan.repaid', (e) => { ... })
//
// We accept the token via query param because the browser EventSource API
// can't set custom headers. The token is short-lived (Privy JWTs are typically
// 15m) so the query-param trade-off is acceptable. The handler does NOT log
// the URL with the token — handler-local logger is used to redact it.
package streams

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/middleware"
)

// Heartbeat interval — keep the connection alive through reverse-proxies
// (Cloudflare, nginx, AWS ALB all idle-time-out otherwise after 60-100s).
// 25s is below every common proxy default.
const heartbeatInterval = 25 * time.Second

// Handler holds dependencies for the SSE endpoint.
type Handler struct {
	Hub   *Hub
	Auth  *middleware.PrivyAuth
	Log   *zap.Logger
	// AllowAnonymous bypasses Privy verification for local dev — gated by
	// env var. Never set in production.
	AllowAnonymous bool
}

// Register mounts /api/v1/streams/loans on the given router group.
func (h *Handler) Register(g *gin.RouterGroup) {
	g.GET("/streams/loans", h.serve)
	g.GET("/streams/admin", h.serveAdmin)
}

// serve handles /streams/loans?address=0x…&token=<jwt>
func (h *Handler) serve(c *gin.Context) {
	addr := strings.ToLower(strings.TrimSpace(c.Query("address")))
	if !isHexAddress(addr) {
		c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "address required"})
		return
	}

	// Auth: token may arrive via Authorization header OR ?token= query.
	// Browser EventSource cannot set headers, so query is the supported path.
	token := c.GetHeader("Authorization")
	if token == "" {
		token = c.Query("token")
	}
	if !h.AllowAnonymous {
		if token == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return
		}
		tok, err := h.Auth.VerifyToken(c.Request.Context(), token)
		if err != nil {
			h.Log.Debug("sse auth failed", zap.Error(err))
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return
		}
		// Verify the claimed address is linked to the authenticated user.
		// This prevents a logged-in user from subscribing to another user's
		// stream. The Privy JWT enumerates every wallet (MetaMask, embedded,
		// smart wallet) so MetaMask + embedded users can subscribe with
		// either address.
		linked := middleware.AddressesFromToken(tok)
		ok := false
		for _, a := range linked {
			if strings.EqualFold(a, addr) {
				ok = true
				break
			}
		}
		if !ok {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "address mismatch"})
			return
		}
	}

	h.run(c, addr)
}

// serveAdmin handles /streams/admin — global broadcast (admin dashboard).
// Same auth as serve, but the user must be an admin. For now we accept any
// valid JWT — admin-specific gating is in the existing /admin routes.
func (h *Handler) serveAdmin(c *gin.Context) {
	if !h.AllowAnonymous {
		token := c.GetHeader("Authorization")
		if token == "" {
			token = c.Query("token")
		}
		if _, err := h.Auth.VerifyToken(c.Request.Context(), token); err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "unauthorized"})
			return
		}
	}
	h.run(c, "")
}

// run drives the SSE write-loop for the given address subscription.
// addr = "" subscribes to the global broadcast.
func (h *Handler) run(c *gin.Context, addr string) {
	// SSE headers. X-Accel-Buffering: no tells nginx not to buffer.
	// Cache-Control: no-cache tells reverse proxies not to cache the stream.
	c.Header("Content-Type", "text/event-stream")
	c.Header("Cache-Control", "no-cache, no-transform")
	c.Header("Connection", "keep-alive")
	c.Header("X-Accel-Buffering", "no")
	c.Status(http.StatusOK)

	w := c.Writer
	flusher, ok := w.(http.Flusher)
	if !ok {
		c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "streaming unsupported"})
		return
	}

	// Send the "hello" frame so the client knows the connection is live and
	// can render a green dot in the RealtimeIndicator.
	if _, err := fmt.Fprintf(w, "event: hello\ndata: %s\n\n",
		mustJSON(map[string]any{"address": addr, "ts": time.Now().Unix()})); err != nil {
		return
	}
	flusher.Flush()

	ch, unsub := h.Hub.Subscribe(addr)
	defer unsub()

	ticker := time.NewTicker(heartbeatInterval)
	defer ticker.Stop()

	ctx, cancel := context.WithCancel(c.Request.Context())
	defer cancel()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, err := fmt.Fprint(w, ": heartbeat\n\n"); err != nil {
				return
			}
			flusher.Flush()
		case evt, ok := <-ch:
			if !ok {
				return
			}
			data, err := json.Marshal(evt.Payload)
			if err != nil {
				h.Log.Warn("sse marshal", zap.Error(err))
				continue
			}
			if _, err := fmt.Fprint(w, EncodeSSEFrame(evt, data)); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return `{}`
	}
	return string(b)
}

func isHexAddress(s string) bool {
	if !strings.HasPrefix(s, "0x") || len(s) != 42 {
		return false
	}
	for _, c := range s[2:] {
		if !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')) {
			return false
		}
	}
	return true
}
