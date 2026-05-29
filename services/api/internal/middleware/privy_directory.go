package middleware

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

// PrivyDirectory resolves the *authoritative* set of wallet addresses linked to
// a Privy user (DID) via the Privy server API. This is the robust source of
// truth for authorization: it returns the embedded wallet AND every external
// wallet (MetaMask, Backpack, Rabby, …) the user has linked — regardless of
// which one happens to be encoded in the access-token claim.
//
// The JWT fast-path (extractWalletAddresses) is still tried first; this
// directory is the fallback so that connecting any linked wallet "just works".
//
// Results are cached per-DID for a short TTL so the hot path does not make a
// Privy API call on every request.
type PrivyDirectory struct {
	appID      string
	appSecret  string
	baseURL    string
	httpClient *http.Client
	ttl        time.Duration

	mu    sync.Mutex
	cache map[string]dirEntry
}

type dirEntry struct {
	wallets []string
	expires time.Time
}

// NewPrivyDirectory returns nil when credentials are absent so callers can wire
// it unconditionally and treat nil as "directory disabled".
func NewPrivyDirectory(appID, appSecret string) *PrivyDirectory {
	if strings.TrimSpace(appID) == "" || strings.TrimSpace(appSecret) == "" {
		return nil
	}
	return &PrivyDirectory{
		appID:      appID,
		appSecret:  appSecret,
		baseURL:    "https://auth.privy.io",
		httpClient: &http.Client{Timeout: 6 * time.Second},
		ttl:        5 * time.Minute,
		cache:      make(map[string]dirEntry),
	}
}

// LinkedWallets returns the lowercase EVM addresses linked to the given Privy
// DID. Cached for the directory TTL. Returns nil (not an error) when the
// directory is disabled so callers can fall through to a plain deny.
func (d *PrivyDirectory) LinkedWallets(ctx context.Context, did string) ([]string, error) {
	if d == nil || strings.TrimSpace(did) == "" {
		return nil, nil
	}

	d.mu.Lock()
	if e, ok := d.cache[did]; ok && time.Now().Before(e.expires) {
		w := e.wallets
		d.mu.Unlock()
		return w, nil
	}
	d.mu.Unlock()

	wallets, err := d.fetch(ctx, did)
	if err != nil {
		return nil, err
	}

	d.mu.Lock()
	d.cache[did] = dirEntry{wallets: wallets, expires: time.Now().Add(d.ttl)}
	d.mu.Unlock()
	return wallets, nil
}

type privyUserResponse struct {
	LinkedAccounts []struct {
		Type    string `json:"type"`
		Address string `json:"address"`
	} `json:"linked_accounts"`
}

func (d *PrivyDirectory) fetch(ctx context.Context, did string) ([]string, error) {
	url := fmt.Sprintf("%s/api/v1/users/%s", d.baseURL, did)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	// Privy server API: HTTP Basic (appID:appSecret) + privy-app-id header.
	req.SetBasicAuth(d.appID, d.appSecret)
	req.Header.Set("privy-app-id", d.appID)
	req.Header.Set("Accept", "application/json")

	resp, err := d.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("privy users API: status %d", resp.StatusCode)
	}

	var body privyUserResponse
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, err
	}

	var out []string
	seen := map[string]struct{}{}
	for _, acc := range body.LinkedAccounts {
		if acc.Type != "wallet" && acc.Type != "smart_wallet" {
			continue
		}
		addr := strings.ToLower(strings.TrimSpace(acc.Address))
		if addr == "" {
			continue
		}
		if _, dup := seen[addr]; dup {
			continue
		}
		seen[addr] = struct{}{}
		out = append(out, addr)
	}
	return out, nil
}
