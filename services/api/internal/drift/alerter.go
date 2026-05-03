package drift

import (
	"context"
	"encoding/json"
	"strings"

	"go.uber.org/zap"

	"github.com/revalon/api/internal/db"
)

// DBAlerter persists drift_alerts rows + writes an audit_event so the admin
// dashboard / event log surfaces alert state changes.
//
// Notification dispatch (email / push / discord) is intentionally NOT in V1 —
// we record the alert and the FE/admin shows it. Wire SES / SNS / Slack
// downstream by adding a notifier interface here.
type DBAlerter struct {
	db  *db.Pool
	log *zap.Logger
}

func NewDBAlerter(p *db.Pool, log *zap.Logger) *DBAlerter { return &DBAlerter{db: p, log: log} }

func (a *DBAlerter) Emit(ctx context.Context, loanID, conditionID, borrower, level string, m DriftMetrics) error {
	metricsJSON, _ := MarshalMetrics(m)
	triggersJSON, _ := json.Marshal(m.Triggers)

	if _, err := a.db.Exec(ctx, `
        INSERT INTO drift_alerts
            (loan_id, condition_id, alert_level, trigger_reasons, metrics_snapshot, borrower_address)
        VALUES ($1, $2, $3, $4, $5, $6)
    `, strings.ToLower(loanID), conditionID, level, triggersJSON, metricsJSON, strings.ToLower(borrower)); err != nil {
		return err
	}
	if _, err := a.db.Exec(ctx, `
        INSERT INTO audit_events (type, actor, payload_json) VALUES ('drift_alert', 'drift_monitor', $1)
    `, metricsJSON); err != nil {
		a.log.Warn("drift: audit insert", zap.Error(err))
	}
	a.log.Info("drift alert",
		zap.String("loanID", loanID),
		zap.String("conditionID", conditionID),
		zap.String("level", level),
		zap.Int64("absoluteDriftBPS", m.AbsoluteDriftBPS),
		zap.Strings("triggers", m.Triggers),
	)
	return nil
}
