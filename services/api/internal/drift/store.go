package drift

import (
	"context"
	"strings"
	"time"

	"github.com/shopspring/decimal"

	"github.com/revalon/api/internal/db"
)

// Store wraps read-only DB access for drift state used by httpapi handlers.
type Store struct{ db *db.Pool }

func NewStore(p *db.Pool) *Store { return &Store{db: p} }

// LoanDriftView is the per-loan summary the /loans/:id page renders.
type LoanDriftView struct {
	LoanID                string          `json:"loanId"`
	ConditionID           string          `json:"conditionId"`
	AlertLevel            string          `json:"alertLevel"`
	PriorAlertLevel       string          `json:"priorAlertLevel"`
	AbsoluteDriftBPS      int64           `json:"absoluteDriftBps"`
	Direction             string          `json:"direction"`
	VelocityBPSPerHour    decimal.Decimal `json:"velocityBpsPerHour"`
	ResidualValuePct      decimal.Decimal `json:"residualValuePct"`
	VolumeDecayPct        decimal.Decimal `json:"volumeDecayPct"`
	XPlatformDeltaBPS     int64           `json:"xplatformDeltaBps"`
	BaselineImpliedProb   decimal.Decimal `json:"baselineImpliedProb"`
	CurrentImpliedProb    decimal.Decimal `json:"currentImpliedProb"`
	BaselineResidualValue int64           `json:"baselineResidualValueAtomic"`
	CurrentResidualValue  int64           `json:"currentResidualValueAtomic"`
	LastCheckedAt         time.Time       `json:"lastCheckedAt"`
	CheckCount            int             `json:"checkCount"`
}

// GetByLoan returns the drift_states row(s) for a loan. Most loans have one
// per-condition row but multi-leg loans can have several.
func (s *Store) GetByLoan(ctx context.Context, loanID string) ([]LoanDriftView, error) {
	rows, err := s.db.Query(ctx, `
        SELECT
            loan_id, condition_id, alert_level, prior_alert_level,
            absolute_drift_bps, direction, drift_velocity_bps_per_hour,
            residual_value_pct_of_orig, volume_decay_pct,
            current_xplatform_bps - baseline_xplatform_bps,
            baseline_implied_prob, current_implied_prob,
            baseline_residual_value, current_residual_value,
            last_checked_at, check_count
          FROM drift_states
         WHERE loan_id = $1
         ORDER BY condition_id ASC
    `, strings.ToLower(loanID))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]LoanDriftView, 0, 4)
	for rows.Next() {
		var v LoanDriftView
		if err := rows.Scan(
			&v.LoanID, &v.ConditionID, &v.AlertLevel, &v.PriorAlertLevel,
			&v.AbsoluteDriftBPS, &v.Direction, &v.VelocityBPSPerHour,
			&v.ResidualValuePct, &v.VolumeDecayPct, &v.XPlatformDeltaBPS,
			&v.BaselineImpliedProb, &v.CurrentImpliedProb,
			&v.BaselineResidualValue, &v.CurrentResidualValue,
			&v.LastCheckedAt, &v.CheckCount,
		); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// ActiveAlertView is the admin dashboard row.
type ActiveAlertView struct {
	LoanID          string    `json:"loanId"`
	ConditionID     string    `json:"conditionId"`
	BorrowerAddress string    `json:"borrowerAddress"`
	AlertLevel      string    `json:"alertLevel"`
	TriggerReasons  []byte    `json:"triggerReasons"`  // JSONB raw
	MetricsSnapshot []byte    `json:"metricsSnapshot"` // JSONB raw
	CreatedAt       time.Time `json:"createdAt"`
}

// ListActiveAlerts returns unresolved drift_alerts ordered newest-first.
func (s *Store) ListActiveAlerts(ctx context.Context, limit int) ([]ActiveAlertView, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(ctx, `
        SELECT loan_id, condition_id, borrower_address, alert_level,
               trigger_reasons, metrics_snapshot, created_at
          FROM drift_alerts
         WHERE resolved_at IS NULL
         ORDER BY created_at DESC
         LIMIT $1
    `, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ActiveAlertView, 0, limit)
	for rows.Next() {
		var v ActiveAlertView
		if err := rows.Scan(
			&v.LoanID, &v.ConditionID, &v.BorrowerAddress, &v.AlertLevel,
			&v.TriggerReasons, &v.MetricsSnapshot, &v.CreatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}
