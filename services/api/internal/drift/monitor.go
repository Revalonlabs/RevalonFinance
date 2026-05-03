package drift

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/shopspring/decimal"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/db"
)

// DriftMonitor is a persistent goroutine that walks every active loan,
// recomputes drift metrics, persists the new state, and emits alerts when the
// classification changes. Runs inside the api process for V1 — easy to spin
// out into a dedicated keeper container later (cmd/keeper).
type DriftMonitor struct {
	db           *db.Pool
	feed         ArbDataFeed
	alerter      Alerter
	baseInterval time.Duration
	fastInterval time.Duration
	log          *zap.Logger
}

// Alerter is implemented by emitter.go (and stubbed in tests).
type Alerter interface {
	Emit(ctx context.Context, loanID, conditionID, borrower, level string, m DriftMetrics) error
}

// New constructs a monitor. Both intervals default to spec values when zero.
func New(p *db.Pool, feed ArbDataFeed, alerter Alerter, baseInterval, fastInterval time.Duration, log *zap.Logger) *DriftMonitor {
	if baseInterval <= 0 {
		baseInterval = 5 * time.Minute
	}
	if fastInterval <= 0 {
		fastInterval = 60 * time.Second
	}
	return &DriftMonitor{
		db: p, feed: feed, alerter: alerter,
		baseInterval: baseInterval, fastInterval: fastInterval, log: log,
	}
}

// Run loops until ctx cancellation. Tick interval shortens automatically when
// any loan is at yellow-or-above to react faster to deterioration.
func (m *DriftMonitor) Run(ctx context.Context) error {
	current := m.baseInterval
	t := time.NewTimer(current)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
			next := m.tick(ctx)
			current = m.baseInterval
			if next {
				current = m.fastInterval
			}
			t.Reset(current)
		}
	}
}

// tick returns true if any loan is in yellow-or-above (poll faster next).
func (m *DriftMonitor) tick(ctx context.Context) bool {
	states, err := m.loadActiveStates(ctx)
	if err != nil {
		m.log.Warn("drift: load states", zap.Error(err))
		return false
	}
	anyAlerting := false
	for _, st := range states {
		snap, err := m.feed.GetLatestForCondition(ctx, st.ConditionID)
		if err != nil {
			m.log.Debug("drift: no live data, skipping",
				zap.String("loanID", st.LoanID),
				zap.String("conditionID", st.ConditionID),
				zap.Error(err),
			)
			continue
		}
		if time.Since(snap.LastScanAt) > 30*time.Minute {
			m.log.Warn("drift: stale arb data, skipping",
				zap.String("conditionID", st.ConditionID),
				zap.Duration("age", time.Since(snap.LastScanAt)),
			)
			continue
		}

		st.PriorProb = st.CurrentProb
		st.PriorCheckAt = st.LastCheckedAt
		st.CurrentProb = snap.ImpliedProb
		st.CurrentVolume24h = snap.Volume24hAtomic
		st.CurrentXPlatformBPS = snap.CrossPlatformDevBPS
		st.CurrentResidualValue = m.estimateResidualValue(st, snap)
		st.LastCheckedAt = time.Now()

		metrics := ComputeDriftMetrics(st)
		if err := m.persist(ctx, st, snap, metrics); err != nil {
			m.log.Error("drift: persist failed", zap.Error(err))
			continue
		}

		// Spec: emit on every alert level change, including transitions back to
		// 'none' so the UI / borrower notifications clear cleanly.
		if metrics.AlertLevel != st.PriorAlertLevel {
			if err := m.alerter.Emit(ctx, st.LoanID, st.ConditionID, st.BorrowerAddress, metrics.AlertLevel, metrics); err != nil {
				m.log.Warn("drift: alert emit", zap.Error(err))
			}
		}
		if metrics.AlertLevel != AlertNone {
			anyAlerting = true
		}
	}
	return anyAlerting
}

// estimateResidualValue computes "current $-value of residual tokens" using
// the post-price from the snapshot. Assumes residual is held on the YES side
// when current_yes > 0.5; symmetric for NO side. We approximate with the
// baseline residual quantity (constant once loan opens) × current price.
func (m *DriftMonitor) estimateResidualValue(st DriftState, snap *ArbSnapshot) int64 {
	yesPriceAtomic := decimal.NewFromInt(int64(snap.ImpliedProb.Mul(decimal.NewFromInt(1_000_000)).IntPart()))
	noPriceAtomic := decimal.NewFromInt(1_000_000).Sub(yesPriceAtomic)

	if st.BaselineResidualValue == 0 {
		return 0
	}
	// Approximation: residual side held the whole baseline value; reprice at
	// the side that's still > 0 — caller stores baseline residual as USDC value
	// at origination, so we scale by ratio of current side price to baseline.
	pickPrice := yesPriceAtomic
	if st.CurrentProb.LessThan(decimal.NewFromFloat(0.5)) {
		pickPrice = noPriceAtomic
	}
	if pickPrice.IsZero() {
		return 0
	}
	// scale = pickPrice / 1_000_000  (price is per atomic unit)
	scaled := decimal.NewFromInt(st.BaselineResidualValue).
		Mul(pickPrice).
		Div(decimal.NewFromInt(1_000_000))
	return scaled.IntPart()
}

func (m *DriftMonitor) loadActiveStates(ctx context.Context) ([]DriftState, error) {
	rows, err := m.db.Query(ctx, `
        SELECT
            ds.loan_id, ds.condition_id, l.borrower_address,
            ds.baseline_implied_prob, ds.baseline_residual_value, ds.baseline_volume_24h, ds.baseline_xplatform_bps,
            ds.current_implied_prob, ds.current_residual_value, ds.current_volume_24h, ds.current_xplatform_bps,
            COALESCE(ds.prior_implied_prob, ds.baseline_implied_prob),
            COALESCE(ds.prior_check_at, ds.created_at),
            ds.last_checked_at, ds.alert_level
          FROM drift_states ds
          JOIN loans l ON l.loan_id = ds.loan_id
         WHERE l.state = 'active'
    `)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]DriftState, 0, 64)
	for rows.Next() {
		var st DriftState
		if err := rows.Scan(
			&st.LoanID, &st.ConditionID, &st.BorrowerAddress,
			&st.BaselineProb, &st.BaselineResidualValue, &st.BaselineVolume24h, &st.BaselineXPlatformBPS,
			&st.CurrentProb, &st.CurrentResidualValue, &st.CurrentVolume24h, &st.CurrentXPlatformBPS,
			&st.PriorProb, &st.PriorCheckAt,
			&st.LastCheckedAt, &st.PriorAlertLevel,
		); err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

func (m *DriftMonitor) persist(ctx context.Context, st DriftState, snap *ArbSnapshot, dm DriftMetrics) error {
	yesPriceAtomic := snap.ImpliedProb.Mul(decimal.NewFromInt(1_000_000)).IntPart()
	_, err := m.db.Exec(ctx, `
        UPDATE drift_states
           SET current_yes_price = $1,
               current_implied_prob = $2,
               current_volume_24h = $3,
               current_liquidity = $4,
               current_xplatform_bps = $5,
               current_residual_value = $6,
               absolute_drift_bps = $7,
               direction = $8,
               drift_velocity_bps_per_hour = $9,
               residual_value_pct_of_orig = $10,
               volume_decay_pct = $11,
               prior_alert_level = alert_level,
               alert_level = $12,
               prior_implied_prob = $13,
               prior_check_at = $14,
               last_checked_at = $15,
               check_count = check_count + 1
         WHERE loan_id = $16 AND condition_id = $17
    `,
		yesPriceAtomic,
		snap.ImpliedProb,
		st.CurrentVolume24h,
		snap.TotalLiquidityAtomic,
		st.CurrentXPlatformBPS,
		st.CurrentResidualValue,
		dm.AbsoluteDriftBPS,
		dm.Direction,
		dm.VelocityBPSPerHour,
		dm.ResidualValuePct,
		dm.VolumeDecayPct,
		dm.AlertLevel,
		st.PriorProb,
		st.PriorCheckAt,
		st.LastCheckedAt,
		strings.ToLower(st.LoanID),
		st.ConditionID,
	)
	return err
}

// MarshalMetrics is exposed for the alerter and admin endpoints.
func MarshalMetrics(m DriftMetrics) ([]byte, error) {
	return json.Marshal(struct {
		AbsoluteDriftBPS   int64           `json:"absoluteDriftBps"`
		Direction          string          `json:"direction"`
		VelocityBPSPerHour decimal.Decimal `json:"velocityBpsPerHour"`
		ResidualValuePct   decimal.Decimal `json:"residualValuePct"`
		VolumeDecayPct     decimal.Decimal `json:"volumeDecayPct"`
		XPlatformDeltaBPS  int64           `json:"xplatformDeltaBps"`
		AlertLevel         string          `json:"alertLevel"`
		Triggers           []string        `json:"triggers"`
	}{
		AbsoluteDriftBPS:   m.AbsoluteDriftBPS,
		Direction:          m.Direction,
		VelocityBPSPerHour: m.VelocityBPSPerHour,
		ResidualValuePct:   m.ResidualValuePct,
		VolumeDecayPct:     m.VolumeDecayPct,
		XPlatformDeltaBPS:  m.XPlatformDeltaBPS,
		AlertLevel:         m.AlertLevel,
		Triggers:           m.Triggers,
	})
}

// silence unused warning for `fmt` if we drop the stale-data Sprintf call later.
var _ = fmt.Sprintf
