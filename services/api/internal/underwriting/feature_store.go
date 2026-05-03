package underwriting

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/shopspring/decimal"

	"github.com/revalon/api/internal/db"
)

// FeatureStore wraps the DB calls the LTVEngine + DriftMonitor need.
// Hand-written pgx; no ORM. All money still atomic units.
type FeatureStore struct {
	db *db.Pool
}

func NewFeatureStore(p *db.Pool) *FeatureStore { return &FeatureStore{db: p} }

// GetLatestFeatures returns the freshest market_features_cache row per
// condition_id, batched in one query. Missing rows simply omit from the map.
func (s *FeatureStore) GetLatestFeatures(ctx context.Context, conditionIDs []string) (map[string]MarketFeatures, error) {
	out := make(map[string]MarketFeatures, len(conditionIDs))
	if len(conditionIDs) == 0 {
		return out, nil
	}

	rows, err := s.db.Query(ctx, `
        SELECT DISTINCT ON (condition_id)
            id, condition_id, platform, snapshot_ts,
            yes_price_atomic, no_price_atomic,
            bid_ask_spread_bps, implied_prob, cross_platform_deviation_bps,
            arb_confidence,
            volume_24h_atomic, total_liquidity_atomic,
            category, expiry_ts, days_to_expiry, resolution_objectivity,
            prob_distance_from_50, liquidity_tier
          FROM market_features_cache
         WHERE condition_id = ANY($1::text[])
         ORDER BY condition_id, snapshot_ts DESC
    `, conditionIDs)
	if err != nil {
		return nil, fmt.Errorf("feature_store: query: %w", err)
	}
	defer rows.Close()

	now := time.Now()
	for rows.Next() {
		var f MarketFeatures
		var yesPrice, noPrice int64
		var snapshotTS time.Time
		var expiryTS *time.Time
		if err := rows.Scan(
			&f.FeaturesSnapshotID, &f.ConditionID, &f.Platform, &snapshotTS,
			&yesPrice, &noPrice,
			&f.BidAskSpreadBPS, &f.ImpliedProb, &f.CrossPlatformDeviationBPS,
			&f.ArbConfidence,
			&f.Volume24hAtomic, &f.TotalLiquidityAtomic,
			&f.Category, &expiryTS, &f.DaysToExpiry, &f.ResolutionObjectivity,
			&f.ProbDistanceFrom50, &f.LiquidityTier,
		); err != nil {
			return nil, fmt.Errorf("feature_store: scan: %w", err)
		}
		if expiryTS != nil {
			f.ExpiryTS = *expiryTS
		}
		f.SnapshotAge = now.Sub(snapshotTS)
		out[f.ConditionID] = f
	}
	return out, rows.Err()
}

// FeatureUpsert is the row shape FeatureSyncService writes per market.
type FeatureUpsert struct {
	ConditionID                string
	Platform                   string
	YesPriceAtomic             int64
	NoPriceAtomic              int64
	BidAskSpreadBPS            int64
	ImpliedProb                decimal.Decimal
	CrossPlatformDeviationBPS  int64
	BestArbProfitPer100Atomic  int64
	ArbConfidence              string
	Volume24hAtomic            int64
	TotalLiquidityAtomic       int64
	Category                   string
	ExpiryTS                   *time.Time
	DaysToExpiry               int
	ResolutionObjectivity      string
	ProbDistanceFrom50         decimal.Decimal
	LiquidityTier              string
	DataSource                 string
}

// UpsertFeatures inserts a fresh snapshot per condition; PRIMARY KEY uniqueness
// on (condition_id, platform, snapshot_ts) means duplicates within the same
// instant are silently ignored.
func (s *FeatureStore) UpsertFeatures(ctx context.Context, batch []FeatureUpsert) (int, error) {
	if len(batch) == 0 {
		return 0, nil
	}
	const stmt = `
        INSERT INTO market_features_cache (
            condition_id, platform, snapshot_ts,
            yes_price_atomic, no_price_atomic,
            bid_ask_spread_bps, implied_prob, cross_platform_deviation_bps,
            best_arb_profit_per_100, arb_confidence,
            volume_24h_atomic, total_liquidity_atomic,
            category, expiry_ts, days_to_expiry, resolution_objectivity,
            prob_distance_from_50, liquidity_tier, data_source
        ) VALUES (
            $1, $2, NOW(),
            $3, $4,
            $5, $6, $7,
            $8, $9,
            $10, $11,
            $12, $13, $14, $15,
            $16, $17, $18
        )
        ON CONFLICT (condition_id, platform, snapshot_ts) DO NOTHING
    `
	inserted := 0
	for _, u := range batch {
		ct, err := s.db.Exec(ctx, stmt,
			u.ConditionID, u.Platform,
			u.YesPriceAtomic, u.NoPriceAtomic,
			u.BidAskSpreadBPS, u.ImpliedProb, u.CrossPlatformDeviationBPS,
			u.BestArbProfitPer100Atomic, u.ArbConfidence,
			u.Volume24hAtomic, u.TotalLiquidityAtomic,
			u.Category, u.ExpiryTS, u.DaysToExpiry, u.ResolutionObjectivity,
			u.ProbDistanceFrom50, u.LiquidityTier, u.DataSource,
		)
		if err != nil {
			return inserted, fmt.Errorf("feature_store: upsert %s: %w", u.ConditionID, err)
		}
		if ct.RowsAffected() > 0 {
			inserted++
		}
	}
	return inserted, nil
}

// LTVDecisionRow is the per-(quote, condition) row written when a quote is
// generated. Reconciler later patches in loan_id once the loan opens, and the
// outcome columns once the loan closes.
type LTVDecisionRow struct {
	QuoteID     string
	ConditionID string
	Result      *LTVResult
}

// PersistLTVDecisions writes one row per condition. Best-effort: we never want
// a DB failure to block quote signing, but we do log the failure upstream.
func (s *FeatureStore) PersistLTVDecisions(ctx context.Context, rows []LTVDecisionRow) error {
	if len(rows) == 0 {
		return nil
	}
	const stmt = `
        INSERT INTO ltv_decisions (
            quote_id, condition_id, features_snapshot_id,
            base_ltv_floor_bps, base_ltv_risk_bps,
            multiplier_time, multiplier_prob, multiplier_liquidity,
            multiplier_spread, multiplier_xplatform, multiplier_category,
            multiplier_objectivity, multiplier_total,
            computed_ltv_floor_bps, computed_ltv_risk_bps,
            hard_cap_applied, explanation_text, fallback_used
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
    `
	for _, r := range rows {
		var snapshotID any
		if r.Result.FeatureSnapshotID > 0 {
			snapshotID = r.Result.FeatureSnapshotID
		}
		_, err := s.db.Exec(ctx, stmt,
			r.QuoteID, r.ConditionID, snapshotID,
			r.Result.BaseFloorLTVBPS, r.Result.BaseRiskLTVBPS,
			r.Result.Multipliers.Time, r.Result.Multipliers.Probability, r.Result.Multipliers.Liquidity,
			r.Result.Multipliers.Spread, r.Result.Multipliers.XPlatform, r.Result.Multipliers.Category,
			r.Result.Multipliers.Objectivity, r.Result.Multipliers.Total,
			r.Result.FloorLTVBPS, r.Result.RiskLTVBPS,
			r.Result.HardCapApplied, r.Result.ExplanationText, r.Result.FallbackUsed,
		)
		if err != nil {
			return fmt.Errorf("feature_store: persist decision %s/%s: %w", r.QuoteID, r.ConditionID, err)
		}
	}
	return nil
}

// LinkLoanToDecisions sets ltv_decisions.loan_id once the reconciler observes
// LoanOpened. We have the borrower's quote_id from the digest match; that's
// enough to back-fill all rows for this loan.
func (s *FeatureStore) LinkLoanToDecisions(ctx context.Context, quoteID, loanID string) error {
	if quoteID == "" || loanID == "" {
		return errors.New("feature_store: quoteID and loanID required")
	}
	_, err := s.db.Exec(ctx,
		`UPDATE ltv_decisions SET loan_id = $1 WHERE quote_id = $2 AND loan_id IS NULL`,
		strings.ToLower(loanID), quoteID)
	return err
}

// MarkLoanClosed records loan outcome on every ltv_decisions row for that loan.
// Used by reconciler when transitioning to closed_repaid / closed_liquidated.
func (s *FeatureStore) MarkLoanClosed(ctx context.Context, loanID, reason string, badDebt bool) error {
	_, err := s.db.Exec(ctx, `
        UPDATE ltv_decisions
           SET loan_closed_at = NOW(),
               close_reason   = $2,
               bad_debt_occurred = $3
         WHERE loan_id = $1
    `, strings.ToLower(loanID), reason, badDebt)
	return err
}

// CategoryUtilisation returns current outstanding atomic per category — used by
// quote validation to enforce per-category caps and by /admin to show bars.
func (s *FeatureStore) CategoryUtilisation(ctx context.Context) (map[string]CategoryUsage, error) {
	rows, err := s.db.Query(ctx, `
        SELECT category, outstanding_atomic::text, max_pct_bps
          FROM pool_category_state
    `)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]CategoryUsage, 8)
	for rows.Next() {
		var u CategoryUsage
		if err := rows.Scan(&u.Category, &u.OutstandingAtomic, &u.MaxPctBPS); err != nil {
			return nil, err
		}
		out[u.Category] = u
	}
	return out, rows.Err()
}

// CategoryUsage mirrors pool_category_state for serialisation.
type CategoryUsage struct {
	Category          string
	OutstandingAtomic string
	MaxPctBPS         int
}

// IncCategoryOutstanding mutates pool_category_state for a category. Called
// when a loan opens / closes from the reconciler. Negative deltas allowed
// (clamped at 0 floor so a stale double-decrement can't cause underflow).
func (s *FeatureStore) IncCategoryOutstanding(ctx context.Context, category string, deltaAtomic int64) error {
	if category == "" {
		category = "other"
	}
	_, err := s.db.Exec(ctx, `
        INSERT INTO pool_category_state (category, outstanding_atomic, max_pct_bps, updated_at)
        VALUES ($1, GREATEST($2::numeric, 0), 2000, NOW())
        ON CONFLICT (category) DO UPDATE SET
            outstanding_atomic = GREATEST(pool_category_state.outstanding_atomic + $2::numeric, 0),
            updated_at = NOW()
    `, category, deltaAtomic)
	return err
}
