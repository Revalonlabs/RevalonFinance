// Package rpcproxy is a hardened, server-side JSON-RPC passthrough.
//
// WHY: the browser (wagmi reads + the Privy embedded wallet's gas/nonce/
// broadcast calls) must NEVER talk to a third-party RPC directly. Doing so
// either exposes the Alchemy API key in the client bundle or lets anyone abuse
// our node from the UI. Instead the frontend points every chain call at
// same-origin `/api/v1/rpc`; this handler forwards it to the server-side
// upstream (RPC_URL_PRIMARY → RPC_URL_FALLBACK) with the key kept on the server.
//
// Defense in depth:
//   - Method DENYLIST — we forward the full standard read + tx-broadcast surface
//     that viem and the Privy embedded wallet actually use (a strict allowlist
//     was too fragile: Privy's internal RPC calls now route through this proxy
//     and an unanticipated method would 403 and wedge signing). We block only
//     node-admin, account-signing, and expensive trace/debug namespaces — the
//     methods that would let someone abuse our node or burn Alchemy quota.
//   - The global CORS middleware already blocks cross-site browser abuse;
//     scripted abuse is bounded by a dedicated per-IP rate limit on the route.
//   - Upstream URLs/keys are never echoed in errors.
package rpcproxy

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"github.com/revalon/api/pkg/httpx"
)

// Max upstream response we will buffer (eth_getLogs can be chunky).
const maxUpstreamBytes = 6 << 20 // 6 MiB

// blockedExact are individually-rejected methods (account signing — a key-less
// node can't serve them and they're phishing-adjacent).
var blockedExact = map[string]bool{
	"eth_sign":            true,
	"eth_signtransaction": true,
}

// blockedPrefixes are whole JSON-RPC namespaces we never expose: node admin,
// mempool/mining internals, and the expensive trace/debug archive methods
// (heavy Alchemy compute units → prime abuse target).
var blockedPrefixes = []string{
	"personal_",
	"admin_",
	"debug_",
	"trace_",
	"txpool_",
	"miner_",
	"engine_",
	"les_",
	"clique_",
	"parity_",
	"db_",
	"shh_",
}

// methodBlocked reports whether a method must be rejected. Everything not
// explicitly blocked is forwarded.
func methodBlocked(method string) bool {
	m := strings.ToLower(strings.TrimSpace(method))
	if m == "" {
		return true
	}
	if blockedExact[m] {
		return true
	}
	for _, p := range blockedPrefixes {
		if strings.HasPrefix(m, p) {
			return true
		}
	}
	return false
}

// Handler forwards allowlisted JSON-RPC calls to the configured upstreams.
type Handler struct {
	log       *zap.Logger
	client    *http.Client
	upstreams []string
}

// NewHandler builds the proxy from server-side RPC URLs (primary first).
func NewHandler(log *zap.Logger, primary, fallback string) *Handler {
	ups := make([]string, 0, 2)
	for _, u := range []string{primary, fallback} {
		if u != "" {
			ups = append(ups, u)
		}
	}
	return &Handler{
		log:       log,
		client:    &http.Client{Timeout: 25 * time.Second},
		upstreams: ups,
	}
}

// Register mounts POST /rpc on the group with the supplied rate limiter.
func (h *Handler) Register(g *gin.RouterGroup, limit gin.HandlerFunc) {
	if limit != nil {
		g.POST("/rpc", limit, h.proxy)
		return
	}
	g.POST("/rpc", h.proxy)
}

type rpcEnvelope struct {
	Method string `json:"method"`
}

func (h *Handler) proxy(c *gin.Context) {
	if len(h.upstreams) == 0 {
		httpx.AbortJSON(c, httpx.New(http.StatusServiceUnavailable, "rpc_unconfigured", "rpc proxy is not configured"))
		return
	}

	raw, err := io.ReadAll(c.Request.Body)
	if err != nil || len(bytes.TrimSpace(raw)) == 0 {
		httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_request", "empty or unreadable request body"))
		return
	}

	if ok, blocked := requestAllowed(raw); !ok {
		if blocked != "" {
			h.log.Warn("rpc proxy: blocked method", zap.String("method", blocked))
		}
		httpx.AbortJSON(c, httpx.New(http.StatusForbidden, "method_not_allowed", "this RPC method is not permitted"))
		return
	}

	var lastErr error
	for _, up := range h.upstreams {
		status, body, ferr := h.forward(c, up, raw)
		if ferr == nil {
			c.Data(status, "application/json", body)
			return
		}
		lastErr = ferr
	}
	h.log.Warn("rpc proxy: all upstreams failed", zap.Error(lastErr))
	httpx.AbortJSON(c, httpx.New(http.StatusBadGateway, "rpc_upstream_failed", "the RPC upstream is temporarily unavailable"))
}

// forward posts the body to one upstream. Returns an error (so the caller tries
// the next upstream) on transport failure or a 5xx; passes through any other
// status + body verbatim (JSON-RPC errors live in 200 bodies).
func (h *Handler) forward(c *gin.Context, url string, body []byte) (int, []byte, error) {
	req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	resp, err := h.client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()

	out, err := io.ReadAll(io.LimitReader(resp.Body, maxUpstreamBytes))
	if err != nil {
		return 0, nil, err
	}
	if resp.StatusCode >= 500 {
		return 0, nil, fmt.Errorf("upstream status %d", resp.StatusCode)
	}
	return resp.StatusCode, out, nil
}

// requestAllowed validates a single JSON-RPC object or a batch array. A request
// is rejected if it is unparseable/empty or if ANY method is on the denylist.
// The returned method name (when non-empty) is the offending method, for logs.
func requestAllowed(raw []byte) (allowed bool, blockedMethod string) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return false, ""
	}
	if trimmed[0] == '[' {
		var batch []rpcEnvelope
		if err := json.Unmarshal(trimmed, &batch); err != nil || len(batch) == 0 {
			return false, ""
		}
		for _, e := range batch {
			if methodBlocked(e.Method) {
				return false, e.Method
			}
		}
		return true, ""
	}
	var one rpcEnvelope
	if err := json.Unmarshal(trimmed, &one); err != nil {
		return false, ""
	}
	if methodBlocked(one.Method) {
		return false, one.Method
	}
	return true, ""
}
