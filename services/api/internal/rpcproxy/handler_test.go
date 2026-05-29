package rpcproxy

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

func init() { gin.SetMode(gin.TestMode) }

func newRouter(h *Handler) *gin.Engine {
	r := gin.New()
	g := r.Group("/api/v1")
	h.Register(g, nil)
	return r
}

func post(r *gin.Engine, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/rpc", bytes.NewReader([]byte(body)))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	return w
}

func TestProxy_ForwardsAllowedMethod(t *testing.T) {
	var gotBody []byte
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		gotBody, _ = io.ReadAll(req.Body)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":"0x13882"}`))
	}))
	defer upstream.Close()

	r := newRouter(NewHandler(zap.NewNop(), upstream.URL, ""))
	w := post(r, `{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}`)

	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", w.Code, w.Body.String())
	}
	if !bytes.Contains(w.Body.Bytes(), []byte(`0x13882`)) {
		t.Fatalf("response not passed through verbatim: %s", w.Body.String())
	}
	if !bytes.Contains(gotBody, []byte(`eth_chainId`)) {
		t.Fatalf("upstream did not receive the original body: %s", gotBody)
	}
}

func TestProxy_RejectsDeniedMethod(t *testing.T) {
	called := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		called = true
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	r := newRouter(NewHandler(zap.NewNop(), upstream.URL, ""))

	// Node-admin / signing / trace namespaces are denied (case-insensitive).
	for _, m := range []string{
		"eth_sign", "eth_signTransaction", "personal_unlockAccount",
		"debug_traceTransaction", "trace_block", "admin_peers", "txpool_content",
		"miner_start", "DEBUG_traceCall",
	} {
		w := post(r, `{"jsonrpc":"2.0","id":1,"method":"`+m+`","params":[]}`)
		if w.Code != http.StatusForbidden {
			t.Fatalf("method %s: status = %d, want 403", m, w.Code)
		}
	}
	if called {
		t.Fatal("upstream should never be contacted for denied methods")
	}
}

func TestProxy_ForwardsStandardMethods(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":"0x1"}`))
	}))
	defer upstream.Close()

	r := newRouter(NewHandler(zap.NewNop(), upstream.URL, ""))

	// The standard read + broadcast surface viem/Privy use must pass through —
	// including methods a prior allowlist forgot (e.g. eth_getProof, eth_accounts).
	for _, m := range []string{
		"eth_chainId", "eth_call", "eth_getBalance", "eth_estimateGas",
		"eth_feeHistory", "eth_getTransactionCount", "eth_getLogs",
		"eth_sendRawTransaction", "eth_getProof", "eth_accounts",
		"eth_createAccessList", "eth_getBlockReceipts",
	} {
		w := post(r, `{"jsonrpc":"2.0","id":1,"method":"`+m+`","params":[]}`)
		if w.Code != http.StatusOK {
			t.Fatalf("method %s: status = %d, want 200", m, w.Code)
		}
	}
}

func TestProxy_BatchRejectsIfAnyDenied(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Fatal("upstream must not be called when a batch contains a denied method")
	}))
	defer upstream.Close()

	r := newRouter(NewHandler(zap.NewNop(), upstream.URL, ""))
	body := `[{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[]},{"jsonrpc":"2.0","id":2,"method":"eth_sign","params":[]}]`
	w := post(r, body)
	if w.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", w.Code)
	}
}

func TestProxy_BatchAllowedForwards(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[{"jsonrpc":"2.0","id":1,"result":"0x1"}]`))
	}))
	defer upstream.Close()

	r := newRouter(NewHandler(zap.NewNop(), upstream.URL, ""))
	body := `[{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]},{"jsonrpc":"2.0","id":2,"method":"eth_call","params":[]}]`
	w := post(r, body)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", w.Code, w.Body.String())
	}
}

func TestProxy_FallsBackOn5xx(t *testing.T) {
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer primary.Close()
	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":"0xabc"}`))
	}))
	defer fallback.Close()

	r := newRouter(NewHandler(zap.NewNop(), primary.URL, fallback.URL))
	w := post(r, `{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}`)
	if w.Code != http.StatusOK || !bytes.Contains(w.Body.Bytes(), []byte("0xabc")) {
		t.Fatalf("expected fallback to serve; status=%d body=%s", w.Code, w.Body.String())
	}
}

func TestProxy_502WhenAllUpstreamsFail(t *testing.T) {
	primary := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer primary.Close()

	r := newRouter(NewHandler(zap.NewNop(), primary.URL, ""))
	w := post(r, `{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}`)
	if w.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", w.Code)
	}
}

func TestProxy_UnconfiguredReturns503(t *testing.T) {
	r := newRouter(NewHandler(zap.NewNop(), "", ""))
	w := post(r, `{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}`)
	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want 503", w.Code)
	}
}

func TestProxy_RejectsEmptyAndGarbageBody(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Fatal("upstream must not be called for bad input")
	}))
	defer upstream.Close()
	r := newRouter(NewHandler(zap.NewNop(), upstream.URL, ""))

	if w := post(r, ``); w.Code != http.StatusBadRequest {
		t.Fatalf("empty body: status = %d, want 400", w.Code)
	}
	if w := post(r, `not-json`); w.Code != http.StatusForbidden {
		// non-JSON fails the method allowlist parse → 403 (never forwarded)
		t.Fatalf("garbage body: status = %d, want 403", w.Code)
	}
}
