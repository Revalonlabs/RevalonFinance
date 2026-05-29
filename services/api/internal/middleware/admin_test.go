package middleware

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// newAdminTestContext builds a Gin context with the given Privy wallets already
// resolved (as the auth middleware would set them) and a recorder to inspect.
func newAdminTestContext(t *testing.T, wallets []string) (*gin.Context, *httptest.ResponseRecorder) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/admin/invites", nil)
	if wallets != nil {
		c.Set(ctxWalletsKey, wallets)
		if len(wallets) > 0 {
			c.Set(ctxAddrKey, wallets[0])
		}
	}
	return c, rec
}

func TestAdminAllowlist_AllowsConfiguredWallet(t *testing.T) {
	admin := "0x69b54db3f0e80ece0a73ca253da47a550054c497"
	mw := AdminAllowlist([]string{admin}, nil, false, nil)

	// Caller authenticated with the admin wallet (mixed-case to prove the
	// comparison is case-insensitive).
	c, rec := newAdminTestContext(t, []string{strings.ToUpper(admin)})
	mw(c)

	if c.IsAborted() {
		t.Fatalf("expected admin wallet to be allowed, got status %d", rec.Code)
	}
}

func TestAdminAllowlist_DeniesOtherWallet(t *testing.T) {
	admin := "0x69b54db3f0e80ece0a73ca253da47a550054c497"
	other := "0x0a199d426936f49050e14966582083453dee8ed5"
	mw := AdminAllowlist([]string{admin}, nil, false, nil)

	c, rec := newAdminTestContext(t, []string{other})
	mw(c)

	if !c.IsAborted() {
		t.Fatal("expected non-admin wallet to be denied")
	}
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
	// Production-style response must NOT leak the seen address.
	if strings.Contains(rec.Body.String(), other) {
		t.Fatalf("prod denial leaked authenticated wallet: %s", rec.Body.String())
	}
}

func TestAdminAllowlist_DeniesWhenNoWalletInToken(t *testing.T) {
	admin := "0x69b54db3f0e80ece0a73ca253da47a550054c497"
	mw := AdminAllowlist([]string{admin}, nil, false, nil)

	c, rec := newAdminTestContext(t, nil)
	mw(c)

	if !c.IsAborted() || rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when token carries no wallet, got status %d aborted=%v", rec.Code, c.IsAborted())
	}
}

func TestAdminAllowlist_EmptyAllowlistDeniesAll(t *testing.T) {
	mw := AdminAllowlist(nil, nil, false, nil)

	c, rec := newAdminTestContext(t, []string{"0x69b54db3f0e80ece0a73ca253da47a550054c497"})
	mw(c)

	if !c.IsAborted() || rec.Code != http.StatusForbidden {
		t.Fatalf("expected empty allowlist to deny all, got status %d", rec.Code)
	}
}

func TestAdminAllowlist_AllowsViaPrivyDirectoryFallback(t *testing.T) {
	admin := "0x69b54db3f0e80ece0a73ca253da47a550054c497"
	embedded := "0x0a199d426936f49050e14966582083453dee8ed5"

	// Privy reports the user has the admin (MetaMask) wallet linked, even though
	// the JWT claim only carried the embedded wallet.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if user, pass, ok := r.BasicAuth(); !ok || user == "" || pass == "" {
			t.Errorf("expected basic auth on privy request")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"linked_accounts":[
			{"type":"email","address":"meet@example.com"},
			{"type":"wallet","address":"` + admin + `"}
		]}`))
	}))
	defer srv.Close()

	dir := &PrivyDirectory{
		appID:      "app",
		appSecret:  "secret",
		baseURL:    srv.URL,
		httpClient: srv.Client(),
		ttl:        time.Minute,
		cache:      map[string]dirEntry{},
	}

	mw := AdminAllowlist([]string{admin}, nil, false, dir)
	c, rec := newAdminTestContext(t, []string{embedded})
	c.Set(ctxUserIDKey, "did:privy:abc123")
	mw(c)

	if c.IsAborted() {
		t.Fatalf("expected directory fallback to allow the linked admin wallet, got %d", rec.Code)
	}
}

func TestAdminAllowlist_DirectoryEnrichesContextForHandlers(t *testing.T) {
	admin := "0x69b54db3f0e80ece0a73ca253da47a550054c497"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"linked_accounts":[{"type":"wallet","address":"` + admin + `"}]}`))
	}))
	defer srv.Close()

	dir := &PrivyDirectory{
		appID: "a", appSecret: "s", baseURL: srv.URL,
		httpClient: srv.Client(), ttl: time.Minute, cache: map[string]dirEntry{},
	}

	// Token carried NO wallet claim — the exact case that broke invite creation
	// with "invalid inviter wallet".
	mw := AdminAllowlist([]string{admin}, nil, false, dir)
	c, _ := newAdminTestContext(t, nil)
	c.Set(ctxUserIDKey, "did:privy:abc123")
	mw(c)

	if c.IsAborted() {
		t.Fatal("expected directory fallback to allow")
	}
	if got := AddressFrom(c); !strings.EqualFold(got, admin) {
		t.Fatalf("AddressFrom after allow = %q, want the admin wallet so handlers can stamp InvitedBy", got)
	}
	if !AddressMatches(c, admin) {
		t.Fatal("expected AddressMatches to find the directory-resolved admin wallet")
	}
}

func TestPrivyDirectory_LinkedWalletsParsesAndCaches(t *testing.T) {
	admin := "0x69b54db3f0e80ece0a73ca253da47a550054c497"
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits++
		_, _ = w.Write([]byte(`{"linked_accounts":[
			{"type":"google_oauth","subject":"x"},
			{"type":"wallet","address":"` + strings.ToUpper(admin) + `"},
			{"type":"smart_wallet","address":"0x000000000000000000000000000000000000cccc"}
		]}`))
	}))
	defer srv.Close()

	dir := &PrivyDirectory{
		appID: "a", appSecret: "s", baseURL: srv.URL,
		httpClient: srv.Client(), ttl: time.Minute, cache: map[string]dirEntry{},
	}

	got, err := dir.LinkedWallets(context.Background(), "did:privy:abc")
	if err != nil {
		t.Fatalf("LinkedWallets: %v", err)
	}
	if len(got) != 2 || got[0] != admin {
		t.Fatalf("wallets = %#v, want [%s, 0x..cccc] lowercased", got, admin)
	}
	// Second call should hit the cache, not the server.
	if _, err := dir.LinkedWallets(context.Background(), "did:privy:abc"); err != nil {
		t.Fatalf("LinkedWallets (cached): %v", err)
	}
	if hits != 1 {
		t.Fatalf("expected 1 server hit (rest cached), got %d", hits)
	}
}

func TestPrivyDirectory_NilWhenUnconfigured(t *testing.T) {
	if NewPrivyDirectory("", "") != nil {
		t.Fatal("expected nil directory when credentials are absent")
	}
	// Nil directory is safe to call.
	var d *PrivyDirectory
	if w, err := d.LinkedWallets(context.Background(), "did"); err != nil || w != nil {
		t.Fatalf("nil directory should return (nil, nil), got (%v, %v)", w, err)
	}
}

func TestAdminAllowlist_DevModeExplainsMismatch(t *testing.T) {
	admin := "0x69b54db3f0e80ece0a73ca253da47a550054c497"
	other := "0x0a199d426936f49050e14966582083453dee8ed5"
	mw := AdminAllowlist([]string{admin}, nil, true, nil)

	c, rec := newAdminTestContext(t, []string{other})
	mw(c)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
	var envelope struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("decode body: %v (%s)", err, rec.Body.String())
	}
	msg := envelope.Error.Message
	if !strings.Contains(msg, other) || !strings.Contains(msg, admin) {
		t.Fatalf("dev denial message should name both wallets, got %q", msg)
	}
}
