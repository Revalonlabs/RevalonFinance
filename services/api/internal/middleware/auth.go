// Package middleware contains Gin middleware: Privy JWT auth, rate limiting,
// request ID + logging, error handling, and audit-event recording.
package middleware

import (
	"context"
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
	ctxClaimsKey = "revalon_claims"
	ctxAddrKey   = "revalon_address"
	ctxUserIDKey = "revalon_user_id"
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
		if addr, ok := extractWalletAddress(tok); ok {
			c.Set(ctxAddrKey, addr)
		}
		c.Next()
	}
}

func extractWalletAddress(tok jwt.Token) (string, bool) {
	if v, ok := tok.Get("wallet"); ok {
		if s, ok := v.(string); ok && s != "" {
			return strings.ToLower(s), true
		}
	}
	if v, ok := tok.Get("linked_accounts"); ok {
		if arr, ok := v.([]any); ok {
			for _, item := range arr {
				if obj, ok := item.(map[string]any); ok {
					if t, _ := obj["type"].(string); t == "wallet" {
						if a, _ := obj["address"].(string); a != "" {
							return strings.ToLower(a), true
						}
					}
				}
			}
		}
	}
	return "", false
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
		auth := AddressFrom(c)
		if auth == "" || auth != got {
			httpx.AbortJSON(c, httpx.ErrForbidden)
			return
		}
		c.Next()
	}
}
