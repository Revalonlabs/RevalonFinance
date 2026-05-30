package faucet

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/ethereum/go-ethereum/common"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/markets"
	"github.com/revalon/api/internal/middleware"
)

func init() { gin.SetMode(gin.TestMode) }

// stubAuth simulates Privy: pulls X-Test-Address from the header and stuffs
// it into the same context key the real middleware uses.
func stubAuth(_ *zap.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		addr := c.GetHeader("X-Test-Address")
		if addr == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "unauthorized"}})
			return
		}
		// the real middleware lowercases addresses for context storage
		c.Set("revalon_address", strings.ToLower(addr))
		if wallets := c.GetHeader("X-Test-Wallets"); wallets != "" {
			var all []string
			for _, part := range strings.Split(wallets, ",") {
				part = strings.ToLower(strings.TrimSpace(part))
				if part != "" {
					all = append(all, part)
				}
			}
			c.Set("revalon_wallet_addresses", all)
		}
		c.Next()
	}
}

func setupRouter(t *testing.T) (*gin.Engine, *Service, *fakeRepo, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: mr.Addr()})

	repo := &fakeRepo{}
	w := newFakeWallet()
	pusd := common.HexToAddress("0xFF255E06eFc490B4364becc964A3f70F14409F3d")
	usdc := common.HexToAddress("0x30Cfd434fC5965027F145682D41A303dE9bf98d7")
	w.pusd, w.usdc = pusd, usdc

	mk := &fakeMarkets{items: []*markets.Market{{
		ConditionID: "0x" + strings.Repeat("ab", 32), Title: "Test", YesTokenID: "1", NoTokenID: "2",
		Source: "polymarket", Status: "active",
	}}}

	svc, err := NewService(zap.NewNop(), rdb, repo, mk, w, Config{
		PusdAddress:  pusd.Hex(),
		UsdcAddress:  usdc.Hex(),
		PusdAtomic:   "1000000000",
		UsdcAtomic:   "1000000000",
		CtfYesAtomic: "120000000", CtfNoAtomic: "120000000",
		PolDripWei:      "500000000000000000",
		PolMinTopupWei:  "100000000000000000",
		CooldownSeconds: 60,
	})
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	r := gin.New()
	g := r.Group("/api/v1")
	NewHandler(svc).Register(g, stubAuth(zap.NewNop()))
	return r, svc, repo, mr
}

func do(t *testing.T, r http.Handler, method, path string, body any, headers ...[2]string) *httptest.ResponseRecorder {
	t.Helper()
	var rdr *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rdr = bytes.NewReader(b)
	} else {
		rdr = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, rdr)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, h := range headers {
		req.Header.Set(h[0], h[1])
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

// ─── /faucet/markets ───────────────────────────────────────────────────

func TestHandler_Markets_Public(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	w := do(t, r, "GET", "/api/v1/faucet/markets", nil)
	if w.Code != 200 {
		t.Fatalf("status = %d, want 200, body=%s", w.Code, w.Body.String())
	}
	var resp struct {
		Markets         []MarketStatus `json:"markets"`
		CooldownSeconds int64          `json:"cooldownSeconds"`
		PusdAddress     string         `json:"pusdAddress"`
		UsdcAddress     string         `json:"usdcAddress"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(resp.Markets) != 1 {
		t.Errorf("markets = %d, want 1", len(resp.Markets))
	}
	if resp.CooldownSeconds != 60 {
		t.Errorf("cooldown = %d, want 60", resp.CooldownSeconds)
	}
	if !common.IsHexAddress(resp.PusdAddress) {
		t.Errorf("pusdAddress not hex: %s", resp.PusdAddress)
	}
}

// ─── /faucet/status ────────────────────────────────────────────────────

func TestHandler_Status_Public(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	addr := "0x000000000000000000000000000000000000abcd"
	w := do(t, r, "GET", "/api/v1/faucet/status/"+addr, nil)
	if w.Code != 200 {
		t.Fatalf("status = %d, body=%s", w.Code, w.Body.String())
	}
	var resp StatusResponse
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Address != addr {
		t.Errorf("address = %s, want %s", resp.Address, addr)
	}
	if !resp.Enabled {
		t.Error("Enabled should be true")
	}
}

func TestHandler_Status_BadAddress(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	w := do(t, r, "GET", "/api/v1/faucet/status/notanaddress", nil)
	if w.Code != http.StatusBadRequest {
		t.Errorf("status = %d, want 400, body=%s", w.Code, w.Body.String())
	}
}

// ─── /faucet/claim ─────────────────────────────────────────────────────

func TestHandler_Claim_RequiresAuth(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	w := do(t, r, "POST", "/api/v1/faucet/claim", map[string]string{"address": "0x000000000000000000000000000000000000eeee"})
	if w.Code != http.StatusUnauthorized {
		t.Errorf("status = %d, want 401, body=%s", w.Code, w.Body.String())
	}
}

func TestHandler_Claim_AllowsAuthenticatedMetaMaskBodyAddress(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	auth := "0x000000000000000000000000000000000000aaaa"
	body := "0x000000000000000000000000000000000000bbbb"
	w := do(t, r, "POST", "/api/v1/faucet/claim",
		map[string]string{"address": body},
		[2]string{"X-Test-Address", auth},
	)
	if w.Code != http.StatusOK {
		t.Errorf("status = %d, want 200, body=%s", w.Code, w.Body.String())
	}
}

func TestHandler_Claim_HappyPath(t *testing.T) {
	r, _, repo, _ := setupRouter(t)
	addr := "0x000000000000000000000000000000000000cccc"
	w := do(t, r, "POST", "/api/v1/faucet/claim",
		map[string]string{"address": addr},
		[2]string{"X-Test-Address", addr},
	)
	if w.Code != 200 {
		t.Fatalf("status = %d, body=%s", w.Code, w.Body.String())
	}
	var receipt ClaimReceipt
	if err := json.Unmarshal(w.Body.Bytes(), &receipt); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if receipt.PusdAtomic != "1000000000" {
		t.Errorf("pUSD = %s", receipt.PusdAtomic)
	}
	if len(repo.rows) != 1 {
		t.Errorf("rows = %d, want 1", len(repo.rows))
	}
}

func TestHandler_Claim_AllowsAnyPrivyLinkedWallet(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	primary := "0x000000000000000000000000000000000000aaaa"
	metamask := "0x000000000000000000000000000000000000bbbb"
	w := do(t, r, "POST", "/api/v1/faucet/claim",
		map[string]string{"address": metamask},
		[2]string{"X-Test-Address", primary},
		[2]string{"X-Test-Wallets", primary + "," + metamask},
	)
	if w.Code != 200 {
		t.Fatalf("status = %d, want 200, body=%s", w.Code, w.Body.String())
	}
}

func TestHandler_Claim_CooldownReturns429(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	addr := "0x000000000000000000000000000000000000dddd"

	// First — 200
	w1 := do(t, r, "POST", "/api/v1/faucet/claim",
		map[string]string{"address": addr},
		[2]string{"X-Test-Address", addr},
	)
	if w1.Code != 200 {
		t.Fatalf("first claim status = %d, body=%s", w1.Code, w1.Body.String())
	}

	// Second — 429
	w2 := do(t, r, "POST", "/api/v1/faucet/claim",
		map[string]string{"address": addr},
		[2]string{"X-Test-Address", addr},
	)
	if w2.Code != http.StatusTooManyRequests {
		t.Fatalf("second claim status = %d, want 429, body=%s", w2.Code, w2.Body.String())
	}
}

func TestHandler_Claim_BadJSON(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	addr := "0x000000000000000000000000000000000000eeee"
	req := httptest.NewRequest("POST", "/api/v1/faucet/claim", strings.NewReader("{not json"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Test-Address", addr)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Errorf("status = %d, want 400", w.Code)
	}
}

// ─── Disabled faucet ───────────────────────────────────────────────────

func TestHandler_Disabled_Returns404(t *testing.T) {
	r := gin.New()
	g := r.Group("/api/v1")
	NewHandler(nil).Register(g, stubAuth(zap.NewNop()))

	for _, p := range []string{"/api/v1/faucet/markets", "/api/v1/faucet/status/0xabc", "/api/v1/faucet/claim"} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", p, nil))
		if w.Code != http.StatusNotFound {
			t.Errorf("%s: status = %d, want 404", p, w.Code)
		}
	}
}

// guard against accidentally importing middleware in case future refactors break — keeps the symbol in use.
var _ = middleware.AddressFrom

// ─── Concurrency ───────────────────────────────────────────────────────

func TestHandler_Claim_ConcurrentSameWallet_OnlyOneSucceeds(t *testing.T) {
	r, _, _, _ := setupRouter(t)
	addr := "0x000000000000000000000000000000000000ffff"

	const N = 10
	var wg sync.WaitGroup
	codes := make(chan int, N)
	for i := 0; i < N; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			w := do(t, r, "POST", "/api/v1/faucet/claim",
				map[string]string{"address": addr},
				[2]string{"X-Test-Address", addr},
			)
			codes <- w.Code
		}()
	}
	wg.Wait()
	close(codes)

	var ok, throttled int
	for c := range codes {
		switch c {
		case 200:
			ok++
		case 429:
			throttled++
		}
	}
	if ok != 1 {
		t.Errorf("ok = %d, want exactly 1", ok)
	}
	if throttled < N-1 {
		t.Errorf("throttled = %d, want >= %d", throttled, N-1)
	}
}

// ─── Sanity: unused math/big import warning guard ──────────────────────

var _ = func(_ context.Context, _ error) *big.Int { return nil }
var _ = errors.New
