package contracts

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"time"
)

const (
	dialAttemptsPerURL = 4
	dialBackoffBase    = 2 * time.Second
	dialBackoffMax     = 15 * time.Second
	dialAttemptTimeout = 45 * time.Second
)

// DialWithFallback tries primary then optional fallback RPC URLs, retrying
// transient network errors on each endpoint.
func DialWithFallback(ctx context.Context, primary, fallback string, expectedChainID int64, addrs Addresses) (*Client, error) {
	urls := uniqueRPCURLs(primary, fallback)
	if len(urls) == 0 {
		return nil, errors.New("contracts: no rpc URLs configured")
	}
	var lastErr error
	for _, rpcURL := range urls {
		c, err := dialOneWithRetry(ctx, rpcURL, expectedChainID, addrs)
		if err == nil {
			return c, nil
		}
		lastErr = fmt.Errorf("%s: %w", redactRPCURL(rpcURL), err)
	}
	return nil, fmt.Errorf("contracts: all rpc endpoints failed: %w", lastErr)
}

func uniqueRPCURLs(primary, fallback string) []string {
	seen := make(map[string]struct{})
	var out []string
	for _, u := range []string{primary, fallback} {
		u = strings.TrimSpace(u)
		if u == "" {
			continue
		}
		if _, ok := seen[u]; ok {
			continue
		}
		seen[u] = struct{}{}
		out = append(out, u)
	}
	return out
}

func dialOneWithRetry(ctx context.Context, rpcURL string, expectedChainID int64, addrs Addresses) (*Client, error) {
	var lastErr error
	backoff := dialBackoffBase
	for attempt := 0; attempt < dialAttemptsPerURL; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(backoff):
				backoff *= 2
				if backoff > dialBackoffMax {
					backoff = dialBackoffMax
				}
			}
		}
		attemptCtx, cancel := context.WithTimeout(ctx, dialAttemptTimeout)
		c, err := dialOnce(attemptCtx, rpcURL, expectedChainID, addrs)
		cancel()
		if err == nil {
			return c, nil
		}
		lastErr = err
		if !isRetryableRPCError(err) {
			return nil, err
		}
	}
	return nil, lastErr
}

func isRetryableRPCError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return errors.Is(err, context.DeadlineExceeded)
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	msg := strings.ToLower(err.Error())
	for _, needle := range []string{
		"tls handshake timeout",
		"i/o timeout",
		"connection reset",
		"connection refused",
		"no such host",
		"eof",
		"broken pipe",
		"temporary failure",
		"network is unreachable",
	} {
		if strings.Contains(msg, needle) {
			return true
		}
	}
	return false
}

func redactRPCURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return "rpc"
	}
	return u.Host
}
