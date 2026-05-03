package drift

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/shopspring/decimal"

	"github.com/revalon/api/internal/marketsync"
)

// ArbDataFeed abstracts the source of current market state for the drift
// monitor. Default impl wraps PredexyClient with a 60-second cache so we
// don't hammer the upstream once per loan per minute.
type ArbDataFeed interface {
	GetLatestForCondition(ctx context.Context, conditionID string) (*ArbSnapshot, error)
}

// ArbSnapshot is the minimal view DriftMonitor needs from the market.
type ArbSnapshot struct {
	ConditionID          string
	ImpliedProb          decimal.Decimal
	BidAskSpreadBPS      int64
	CrossPlatformDevBPS  int64
	Volume24hAtomic      int64
	TotalLiquidityAtomic int64
	LastScanAt           time.Time
}

// PredexyArbFeed implements ArbDataFeed using the marketsync.PredexyClient.
// Cache TTL is intentionally short (60s) — drift monitor reacts to events but
// we still want to spread RPS across loans evenly.
type PredexyArbFeed struct {
	client   *marketsync.PredexyClient
	mu       sync.RWMutex
	cache    map[string]ArbSnapshot
	fetchAt  time.Time
	ttl      time.Duration
}

func NewPredexyArbFeed(client *marketsync.PredexyClient, ttl time.Duration) *PredexyArbFeed {
	if ttl <= 0 {
		ttl = 60 * time.Second
	}
	return &PredexyArbFeed{client: client, ttl: ttl, cache: map[string]ArbSnapshot{}}
}

func (f *PredexyArbFeed) GetLatestForCondition(ctx context.Context, conditionID string) (*ArbSnapshot, error) {
	f.mu.RLock()
	stale := time.Since(f.fetchAt) > f.ttl
	snap, ok := f.cache[conditionID]
	f.mu.RUnlock()

	if !stale && ok {
		return &snap, nil
	}
	if stale {
		if err := f.refresh(ctx); err != nil {
			return nil, err
		}
	}
	f.mu.RLock()
	snap, ok = f.cache[conditionID]
	f.mu.RUnlock()
	if !ok {
		return nil, fmt.Errorf("drift feed: no data for condition %s in current scan", conditionID)
	}
	return &snap, nil
}

func (f *PredexyArbFeed) refresh(ctx context.Context) error {
	opps, _, err := f.client.FetchArbitrageOpportunities(ctx)
	if err != nil {
		return err
	}
	now := time.Now()
	next := make(map[string]ArbSnapshot, len(opps))
	for _, op := range opps {
		mid := (op.BuyPrice + op.SellPrice) / 2.0
		next[op.CanonicalQuestionID] = ArbSnapshot{
			ConditionID:          op.CanonicalQuestionID,
			ImpliedProb:          decimal.NewFromFloat(mid),
			BidAskSpreadBPS:      op.SpreadBPS,
			CrossPlatformDevBPS:  op.SpreadBPS,
			Volume24hAtomic:      int64(op.Volume24h * 1_000_000),
			TotalLiquidityAtomic: int64(op.Liquidity * 1_000_000),
			LastScanAt:           now,
		}
	}
	f.mu.Lock()
	f.cache = next
	f.fetchAt = now
	f.mu.Unlock()
	return nil
}
