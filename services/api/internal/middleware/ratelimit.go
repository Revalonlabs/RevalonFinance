package middleware

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"

	"github.com/revalon/api/pkg/httpx"
)

// RateLimiter is a Redis token-bucket. Per system design §14.4: 60 req/min/IP +
// 20 quotes/min/address.
type RateLimiter struct {
	rdb     *redis.Client
	prefix  string
	onProbe func(bucket, key string, count int)
}

func NewRateLimiter(rdb *redis.Client) *RateLimiter {
	return &RateLimiter{rdb: rdb, prefix: "revalon:ratelimit:"}
}

// SetProbeHandler logs when a client repeatedly hits rate limits (probing).
func (r *RateLimiter) SetProbeHandler(fn func(bucket, key string, count int)) {
	r.onProbe = fn
}

// Limit applies a fixed-window counter for `bucket` keyed by `key`. Returns 429
// if the count exceeds `limit` within `window`.
func (r *RateLimiter) Limit(bucket string, limit int, window time.Duration) gin.HandlerFunc {
	return func(c *gin.Context) {
		var key string
		switch bucket {
		case "ip":
			key = fmt.Sprintf("%s%s:%s", r.prefix, bucket, c.ClientIP())
		case "address":
			addr := AddressFrom(c)
			if addr == "" {
				addr = c.ClientIP() // fallback so unauth probes still rate-limit
			}
			key = fmt.Sprintf("%s%s:%s", r.prefix, bucket, addr)
		default:
			key = fmt.Sprintf("%s%s:%s", r.prefix, bucket, c.ClientIP())
		}
		ctx, cancel := context.WithTimeout(c.Request.Context(), 200*time.Millisecond)
		defer cancel()
		n, err := r.rdb.Incr(ctx, key).Result()
		if err != nil {
			c.Next() // fail-open if Redis is down — log only.
			return
		}
		if n == 1 {
			r.rdb.Expire(ctx, key, window)
		}
		if int(n) > limit {
			if r.onProbe != nil {
				r.onProbe(bucket, key, int(n))
			}
			c.Header("Retry-After", fmt.Sprintf("%d", int(window.Seconds())))
			httpx.AbortJSON(c, httpx.ErrRateLimit)
			return
		}
		c.Header("X-RateLimit-Limit", fmt.Sprintf("%d", limit))
		c.Header("X-RateLimit-Remaining", fmt.Sprintf("%d", limit-int(n)))
		c.Next()
	}
}

// LimitGlobal is a convenience wrapper that bans pure-CPU DOS at the load
// balancer level. The JSON-RPC proxy (/api/v1/rpc) is exempted because chain
// reads poll frequently during tx flows (receipts, balances, gas); it carries
// its own, more generous per-IP bucket via LimitRPC.
func (r *RateLimiter) LimitGlobal() gin.HandlerFunc {
	inner := r.Limit("ip", 60, time.Minute)
	return func(c *gin.Context) {
		if c.FullPath() == "/api/v1/rpc" {
			c.Next()
			return
		}
		inner(c)
	}
}

// LimitQuotes — 20/min per address per system design.
func (r *RateLimiter) LimitQuotes() gin.HandlerFunc {
	return r.Limit("address", 20, time.Minute)
}

// LimitRPC bounds abuse of the upstream node through the same-origin JSON-RPC
// proxy. Chain reads are cheap but frequent (receipt polling at ~1.5s, balance
// refetches), so the per-IP ceiling is high while still capping a scripted
// client from burning Alchemy quota.
func (r *RateLimiter) LimitRPC() gin.HandlerFunc {
	return r.Limit("rpc_ip", 600, time.Minute)
}

// CORSPreflight is a tiny helper used during health checks; not a full CORS impl.
func _() http.Handler { return nil }
