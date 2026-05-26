// Package middleware contains Gin middleware: Privy JWT auth, rate limiting,
// request ID + logging, error handling, and audit-event recording.
package middleware

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jwt"

	"github.com/revalon/api/pkg/httpx"
)

const (
	ctxClaimsKey  = "revalon_claims"
	ctxAddrKey    = "revalon_address"
	ctxWalletsKey = "revalon_wallet_addresses"
	ctxUserIDKey  = "revalon_user_id"
)

// PrivyAuth verifies a Privy JWT against the JWKS endpoint and stuffs claims
// into the Gin context. The borrower wallet address is extracted from the
// `linked_accounts.wallet[0].address` claim if present, else from `wallet`.
//
// The JWKS is cached and refreshed on background errors.
type PrivyAuth struct {
	jwksURL    string
	keySet     jwk.Set
	keysetMu   sync.RWMutex
	lastFetch  time.Time
	httpClient *http.Client
	appID      string
}

// NewPrivyAuth fetches the JWKS once and returns a middleware.
func NewPrivyAuth(ctx context.Context, jwksURL, appID string) (*PrivyAuth, error) {
	if jwksURL == "" {
		return nil, errors.New("middleware: empty jwks URL")
	}
	p := &PrivyAuth{
		jwksURL:    jwksURL,
		httpClient: &http.Client{Timeout: 10 * time.Second},
		appID:      appID,
	}
	if err := p.refresh(ctx); err != nil {
		return nil, err
	}
	return p, nil
}

func (p *PrivyAuth) refresh(ctx context.Context) error {
	set, err := jwk.Fetch(ctx, p.jwksURL, jwk.WithHTTPClient(p.httpClient))
	if err != nil {
		return err
	}
	p.keysetMu.Lock()
	p.keySet = set
	p.lastFetch = time.Now()
	p.keysetMu.Unlock()
	return nil
}

// Required is a middleware that enforces a valid bearer token.
func (p *PrivyAuth) Required() gin.HandlerFunc {
	return p.handler(true)
}

// Optional accepts requests with or without a token; sets context if valid.
func (p *PrivyAuth) Optional() gin.HandlerFunc {
	return p.handler(false)
}

func (p *PrivyAuth) handler(required bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		auth := c.GetHeader("Authorization")
		if !strings.HasPrefix(auth, "Bearer ") {
			if required {
				httpx.AbortJSON(c, httpx.ErrUnauthorized)
				return
			}
			c.Next()
			return
		}
		raw := strings.TrimPrefix(auth, "Bearer ")
		p.keysetMu.RLock()
		set := p.keySet
		p.keysetMu.RUnlock()

		opts := []jwt.ParseOption{
			jwt.WithKeySet(set),
			jwt.WithIssuer("privy.io"),
			jwt.WithAcceptableSkew(60 * time.Second),
		}
		if p.appID != "" {
			opts = append(opts, jwt.WithAudience(p.appID))
		}
		tok, err := jwt.Parse([]byte(raw), opts...)
		if err != nil {
			// Try a JWKS refresh once on key-not-found errors.
			if time.Since(p.lastFetch) > 5*time.Minute {
				_ = p.refresh(c.Request.Context())
				tok, err = jwt.Parse([]byte(raw),
					jwt.WithKeySet(p.keySet),
					jwt.WithIssuer("privy.io"),
				)
			}
			if err != nil {
				if required {
					httpx.AbortJSON(c, httpx.ErrUnauthorized)
					return
				}
				c.Next()
				return
			}
		}
		c.Set(ctxClaimsKey, tok)
		c.Set(ctxUserIDKey, tok.Subject())
		if addrs := extractWalletAddresses(tok); len(addrs) > 0 {
			c.Set(ctxAddrKey, addrs[0])
			c.Set(ctxWalletsKey, addrs)
		}
		c.Next()
	}
}

func extractWalletAddress(tok jwt.Token) (string, bool) {
	addrs := extractWalletAddresses(tok)
	if len(addrs) == 0 {
		return "", false
	}
	return addrs[0], true
}

func extractWalletAddresses(tok jwt.Token) []string {
	var out []string
	add := func(addr string) {
		addr = strings.ToLower(strings.TrimSpace(addr))
		if addr == "" {
			return
		}
		for _, existing := range out {
			if existing == addr {
				return
			}
		}
		out = append(out, addr)
	}

	// Some deployments expose the active wallet here as a string or object.
	for _, key := range []string{"wallet", "wallet_address", "walletAddress", "address"} {
		v, ok := tok.Get(key)
		if !ok {
			continue
		}
		switch w := v.(type) {
		case string:
			add(w)
		case map[string]any:
			a, _ := w["address"].(string)
			add(a)
		}
	}
	// Privy serialises linked accounts under several keys depending on SDK
	// version: linked_accounts (snake), linkedAccounts (camel), or
	// verified_credentials. Sign-in via MetaMask normally appears here as a
	// {type: "wallet", address: 0x...} entry — we accept any of these shapes.
	for _, key := range []string{"linked_accounts", "linkedAccounts", "verified_credentials", "verifiedCredentials"} {
		if v, ok := tok.Get(key); ok {
			for _, addr := range parseLinkedAccountsClaim(v) {
				add(addr)
			}
		}
	}
	return out
}

// parseLinkedAccountsClaim accepts linked_accounts as a JSON string, []any,
// or []map — and prefers wallet / smart_wallet entries with an address field.
func parseLinkedAccountsClaim(v any) []string {
	switch t := v.(type) {
	case string:
		if t == "" {
			return nil
		}
		var arr []map[string]any
		if err := json.Unmarshal([]byte(t), &arr); err != nil {
			return nil
		}
		return walletAddressesFromLinked(arr)
	case []any:
		var out []map[string]any
		for _, item := range t {
			if m, ok := item.(map[string]any); ok {
				out = append(out, m)
			}
		}
		return walletAddressesFromLinked(out)
	case []map[string]any:
		return walletAddressesFromLinked(t)
	default:
		return nil
	}
}

func walletAddressesFromLinked(items []map[string]any) []string {
	var out []string
	add := func(addr string) {
		addr = strings.ToLower(strings.TrimSpace(addr))
		if addr == "" {
			return
		}
		for _, existing := range out {
			if existing == addr {
				return
			}
		}
		out = append(out, addr)
	}

	// Prefer an explicit EOA / embedded wallet, then smart wallet, but keep all
	// wallet-like addresses so MetaMask, embedded wallets, and smart wallets
	// linked to the same Privy user can all pass self-address checks.
	priority := []string{"wallet", "smart_wallet", "solana_wallet"}
	for _, typ := range priority {
		for _, obj := range items {
			tt, _ := obj["type"].(string)
			if tt != typ {
				continue
			}
			a, _ := obj["address"].(string)
			add(a)
		}
	}
	for _, obj := range items {
		tt, _ := obj["type"].(string)
		if tt == "wallet" || tt == "smart_wallet" {
			a, _ := obj["address"].(string)
			add(a)
		}
	}
	return out
}

// VerifyToken parses + validates a raw JWT string against the Privy JWKS.
// Used by non-Gin entry points (e.g. SSE handlers that pass the token via a
// query param because EventSource can't set custom headers).
//
// Returns the parsed token (claims accessible via tok.Get / tok.Subject) or
// an error. Performs the same JWKS refresh-on-miss as the middleware.
func (p *PrivyAuth) VerifyToken(ctx context.Context, raw string) (jwt.Token, error) {
	if raw == "" {
		return nil, errors.New("empty token")
	}
	raw = strings.TrimPrefix(strings.TrimSpace(raw), "Bearer ")

	p.keysetMu.RLock()
	set := p.keySet
	p.keysetMu.RUnlock()

	opts := []jwt.ParseOption{
		jwt.WithKeySet(set),
		jwt.WithIssuer("privy.io"),
		jwt.WithAcceptableSkew(60 * time.Second),
	}
	if p.appID != "" {
		opts = append(opts, jwt.WithAudience(p.appID))
	}
	tok, err := jwt.Parse([]byte(raw), opts...)
	if err != nil && time.Since(p.lastFetch) > 5*time.Minute {
		_ = p.refresh(ctx)
		tok, err = jwt.Parse([]byte(raw),
			jwt.WithKeySet(p.keySet),
			jwt.WithIssuer("privy.io"),
			jwt.WithAcceptableSkew(60*time.Second),
		)
	}
	if err != nil {
		return nil, err
	}
	return tok, nil
}

// AddressesFromToken returns every wallet linked to the given Privy token.
// Convenience for callers that hold a parsed token (e.g. SSE handlers) and
// need to match against the claimed address before subscribing.
func AddressesFromToken(tok jwt.Token) []string {
	return extractWalletAddresses(tok)
}

// AddressFrom returns the authenticated wallet address from the context.
func AddressFrom(c *gin.Context) string {
	if v, ok := c.Get(ctxAddrKey); ok {
		if s, ok := v.(string); ok {
			return s
		}
	}
	return ""
}

// WalletAddressesFrom returns every wallet address Privy says belongs to the
// authenticated user. AddressFrom is kept as the default/primary address for
// logging and legacy callers, but protected self-address routes should use
// AddressMatches so MetaMask + embedded/smart-wallet users are not rejected.
func WalletAddressesFrom(c *gin.Context) []string {
	if v, ok := c.Get(ctxWalletsKey); ok {
		if ss, ok := v.([]string); ok {
			return ss
		}
	}
	if addr := AddressFrom(c); addr != "" {
		return []string{addr}
	}
	return nil
}

func AddressMatches(c *gin.Context, address string) bool {
	want := strings.ToLower(strings.TrimSpace(address))
	if want == "" {
		return false
	}
	for _, addr := range WalletAddressesFrom(c) {
		if strings.EqualFold(addr, want) {
			return true
		}
	}
	return false
}

// UserIDFrom returns the Privy user id (subject claim).
func UserIDFrom(c *gin.Context) string {
	if v, ok := c.Get(ctxUserIDKey); ok {
		if s, ok := v.(string); ok {
			return s
		}
	}
	return ""
}

// RequireAddressMatches verifies the caller is requesting their own data when
// the route accepts a `:address` parameter.
func RequireAddressMatches(param string) gin.HandlerFunc {
	return func(c *gin.Context) {
		got := strings.ToLower(strings.TrimSpace(c.Param(param)))
		if !AddressMatches(c, got) {
			httpx.AbortJSON(c, httpx.ErrForbidden)
			return
		}
		c.Next()
	}
}
