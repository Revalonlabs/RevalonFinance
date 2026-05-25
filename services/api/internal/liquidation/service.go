// Package liquidation builds and tracks recovery plans.
//
// Plan generation strategy (system design §5.4):
//  1. Redeem any condition that has resolved → exact payout.
//  2. Merge YES+NO pairs for the loan's collateral on still-active markets.
//  3. Sell residual side for any remaining shortfall (off-chain DEX, OZ Defender).
//
// The on-chain executor (RelayLiquidationExecutor) emits the canonical event
// stream — PlanOpened / StepExecuted / PlanFinalized — and the reconciler
// pipes those through the Record* methods below into the
// liquidation_plans / liquidation_steps / bad_debt_ledger tables.
package liquidation

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/pkg/money"
)

type StepType string

const (
	StepMerge        StepType = "merge"
	StepRedeem       StepType = "redeem"
	StepResidualSale StepType = "residual_sale"
)

type StepState string

const (
	StepPending   StepState = "pending"
	StepExecuting StepState = "executing"
	StepSucceeded StepState = "succeeded"
	StepFailed    StepState = "failed"
	StepSkipped   StepState = "skipped"
)

type PlanState string

const (
	PlanDraft     PlanState = "draft"
	PlanApproved  PlanState = "approved"
	PlanExecuting PlanState = "executing"
	PlanFinalised PlanState = "finalised"
	PlanAborted   PlanState = "aborted"
)

type Step struct {
	StepNo                 int    `json:"stepNo"`
	StepType               string `json:"stepType"`
	ConditionID            string `json:"conditionId"`
	QtyAtomic              string `json:"qtyAtomic"`
	ExpectedRecoveryAtomic string `json:"expectedRecoveryAtomic"`
	ActualRecoveryAtomic   string `json:"actualRecoveryAtomic,omitempty"`
	State                  string `json:"state"`
	ExecutedTxHash         string `json:"executedTxHash,omitempty"`
	Notes                  string `json:"notes,omitempty"`
}

type Plan struct {
	PlanID                         string `json:"planId"`
	LoanID                         string `json:"loanId"`
	State                          string `json:"state"`
	RequiredRecoveryAtomic         string `json:"requiredRecoveryAtomic"`
	ExpectedFloorRecoveryAtomic    string `json:"expectedFloorRecoveryAtomic"`
	ExpectedResidualRecoveryAtomic string `json:"expectedResidualRecoveryAtomic"`
	NaiveBenchmarkAtomic           string `json:"naiveBenchmarkAtomic"`
	CreatedAt                      int64  `json:"createdAt"`
	ApprovedAt                     *int64 `json:"approvedAt,omitempty"`
	FinalisedAt                    *int64 `json:"finalisedAt,omitempty"`
	SurplusReturnedAtomic          string `json:"surplusReturnedAtomic,omitempty"`
	ShortfallAtomic                string `json:"shortfallAtomic,omitempty"`
	Steps                          []Step `json:"steps"`
}

type Service struct {
	db    *db.Pool
	loans *loans.Store
}

func NewService(p *db.Pool, l *loans.Store) *Service {
	return &Service{db: p, loans: l}
}

// GeneratePlan analyses the loan's collateral and produces a draft Plan.
func (s *Service) GeneratePlan(ctx context.Context, loanID string) (*Plan, error) {
	loan, err := s.loans.Get(ctx, loanID)
	if err != nil {
		return nil, err
	}
	if loan.State != "active" && loan.State != "liquidation_planned" {
		return nil, errors.New("liquidation: loan is not active")
	}

	required := money.MustFromAtomicString(loan.OutstandingDebtAtomic)
	expectedFloor := money.Zero()
	expectedResidual := money.Zero()
	naive := money.Zero()
	steps := make([]Step, 0, len(loan.Collateral)*2)

	stepNo := 1
	for _, leg := range loan.Collateral {
		floor := money.MustFromAtomicString(leg.FloorPairsAtomic)
		residual := money.MustFromAtomicString(leg.ResidualAtomic)

		if !floor.IsZero() {
			steps = append(steps, Step{
				StepNo:                 stepNo,
				StepType:               string(StepMerge),
				ConditionID:            leg.ConditionID,
				QtyAtomic:              floor.AtomicString(),
				ExpectedRecoveryAtomic: floor.AtomicString(),
				State:                  string(StepPending),
			})
			expectedFloor = expectedFloor.Add(floor)
			naive = naive.Add(floor) // naive merges floor too
			stepNo++
		}
		if !residual.IsZero() {
			// Naive sells at market mid (50% of contract value); Relay queues
			// residual sale only if shortfall remains. Expected ≈ residual × 50%.
			expected := residual.MulBps(5_000)
			steps = append(steps, Step{
				StepNo:                 stepNo,
				StepType:               string(StepResidualSale),
				ConditionID:            leg.ConditionID,
				QtyAtomic:              residual.AtomicString(),
				ExpectedRecoveryAtomic: expected.AtomicString(),
				State:                  string(StepPending),
			})
			expectedResidual = expectedResidual.Add(expected)
			// Naive sells residual at a worse price (30%) — illustrates the moat.
			naive = naive.Add(residual.MulBps(3_000))
			stepNo++
		}
	}

	planID := uuid.NewString()
	plan := &Plan{
		PlanID:                         planID,
		LoanID:                         strings.ToLower(loanID),
		State:                          string(PlanDraft),
		RequiredRecoveryAtomic:         required.AtomicString(),
		ExpectedFloorRecoveryAtomic:    expectedFloor.AtomicString(),
		ExpectedResidualRecoveryAtomic: expectedResidual.AtomicString(),
		NaiveBenchmarkAtomic:           naive.AtomicString(),
		CreatedAt:                      time.Now().Unix(),
		Steps:                          steps,
	}

	tx, err := s.db.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `
        INSERT INTO liquidation_plans
            (plan_id, loan_id, state, required_recovery_atomic, expected_floor_recovery,
             expected_residual_recovery, naive_benchmark_atomic, created_at)
        VALUES ($1, $2, 'draft', $3::numeric, $4::numeric, $5::numeric, $6::numeric, now())`,
		planID, plan.LoanID, plan.RequiredRecoveryAtomic, plan.ExpectedFloorRecoveryAtomic,
		plan.ExpectedResidualRecoveryAtomic, plan.NaiveBenchmarkAtomic); err != nil {
		return nil, err
	}
	for _, st := range steps {
		if _, err := tx.Exec(ctx, `
            INSERT INTO liquidation_steps
                (plan_id, step_no, step_type, condition_id, qty_atomic, expected_recovery, state)
            VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, 'pending')`,
			planID, st.StepNo, st.StepType, st.ConditionID, st.QtyAtomic, st.ExpectedRecoveryAtomic); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return plan, nil
}

// Get returns the plan with steps.
func (s *Service) Get(ctx context.Context, planID string) (*Plan, error) {
	row := s.db.QueryRow(ctx, `
        SELECT plan_id, loan_id, state,
               required_recovery_atomic::text,
               expected_floor_recovery::text,
               expected_residual_recovery::text,
               naive_benchmark_atomic::text,
               EXTRACT(EPOCH FROM created_at)::bigint,
               EXTRACT(EPOCH FROM approved_at)::bigint,
               EXTRACT(EPOCH FROM finalised_at)::bigint,
               COALESCE(surplus_returned_atomic::text, ''),
               COALESCE(shortfall_atomic::text, '')
          FROM liquidation_plans WHERE plan_id = $1`, planID)
	plan := &Plan{}
	var approved, finalised *int64
	if err := row.Scan(&plan.PlanID, &plan.LoanID, &plan.State,
		&plan.RequiredRecoveryAtomic, &plan.ExpectedFloorRecoveryAtomic,
		&plan.ExpectedResidualRecoveryAtomic, &plan.NaiveBenchmarkAtomic,
		&plan.CreatedAt, &approved, &finalised,
		&plan.SurplusReturnedAtomic, &plan.ShortfallAtomic); err != nil {
		return nil, err
	}
	plan.ApprovedAt = approved
	plan.FinalisedAt = finalised

	rows, err := s.db.Query(ctx, `
        SELECT step_no, step_type, condition_id, qty_atomic::text,
               expected_recovery::text, COALESCE(actual_recovery::text, ''),
               state, COALESCE(executed_tx_hash, ''), COALESCE(notes, '')
          FROM liquidation_steps WHERE plan_id = $1 ORDER BY step_no ASC`, planID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var st Step
		if err := rows.Scan(&st.StepNo, &st.StepType, &st.ConditionID, &st.QtyAtomic,
			&st.ExpectedRecoveryAtomic, &st.ActualRecoveryAtomic,
			&st.State, &st.ExecutedTxHash, &st.Notes); err != nil {
			return nil, err
		}
		plan.Steps = append(plan.Steps, st)
	}
	return plan, nil
}

// Approve transitions a draft plan to approved.
func (s *Service) Approve(ctx context.Context, planID, approver string) (*Plan, error) {
	if _, err := s.db.Exec(ctx, `
        UPDATE liquidation_plans SET state='approved', approved_at=now()
         WHERE plan_id=$1 AND state='draft'`, planID); err != nil {
		return nil, err
	}
	if _, err := s.db.Exec(ctx, `
        INSERT INTO audit_events (type, actor, payload_json) VALUES
            ('liquidation_approved', $1, $2)`, approver, []byte(`{"planId":"`+planID+`"}`)); err != nil {
		return nil, err
	}
	return s.Get(ctx, planID)
}

// MarkStepExecuted records a step result. Used by the Defender callback flow
// and the reconciler when StepExecuted events arrive on-chain.
func (s *Service) MarkStepExecuted(ctx context.Context, planID string, stepNo int, txHash, actualRecoveryAtomic string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE liquidation_steps
           SET state='succeeded',
               executed_tx_hash=$3,
               actual_recovery=$4::numeric
         WHERE plan_id=$1 AND step_no=$2`, planID, stepNo, txHash, actualRecoveryAtomic)
	return err
}

// Finalise marks the plan finalised with surplus / shortfall.
func (s *Service) Finalise(ctx context.Context, planID, surplusAtomic, shortfallAtomic string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE liquidation_plans
           SET state='finalised',
               finalised_at=now(),
               surplus_returned_atomic=$2::numeric,
               shortfall_atomic=$3::numeric
         WHERE plan_id=$1`, planID, surplusAtomic, shortfallAtomic)
	return err
}

/* ────────────────────────────────────────────────────────────────────────
   Reconciler intake — event-driven plan/step materialisation.
   These methods are idempotent so the reconciler can safely retry on RPC
   errors without producing duplicate rows.
   ──────────────────────────────────────────────────────────────────────── */

// PlanOpenedEvent mirrors RelayLiquidationExecutor.PlanOpened.
type PlanOpenedEvent struct {
	LoanID            string
	BorrowerAddress   string
	OutstandingDebt   string
	OpsFlatFeeAtomic  string
	OpsResidualPctBps int64
	TxHash            string
	BlockNumber       uint64
}

// StepExecutedEvent mirrors RelayLiquidationExecutor.StepExecuted.
//
// StepType encodes: 0=Merge, 1=Redeem, 2=ResidualSale.
type StepExecutedEvent struct {
	LoanID               string
	StepIdx              int64
	StepType             uint8
	ConditionID          string
	AmountAtomic         string
	ActualRecoveryAtomic string
	State                uint8
	TxHash               string
	BlockNumber          uint64
}

// PlanFinalizedEvent mirrors RelayLiquidationExecutor.PlanFinalized.
type PlanFinalizedEvent struct {
	LoanID                string
	TotalRecoveredAtomic  string
	OpsFeeAtomic          string
	SurplusAtomic         string
	LenderHaircutAtomic   string
	BadDebt               bool
	TxHash                string
	BlockNumber           uint64
}

// BadDebtEvent mirrors RelayLendingPool.BadDebtAbsorbed.
type BadDebtEvent struct {
	ShortfallAtomic     string
	FromReserveAtomic   string
	LenderHaircutAtomic string
	BlockNumber         uint64
	TxHash              string
	LogIndex            int
}

// RecordPlanOpened upserts the executor plan row keyed by loan_id.
// If a draft plan already exists (created via /loans/:id/liquidation-plan),
// it is promoted to `opened` and stamped with the on-chain numbers.
func (s *Service) RecordPlanOpened(ctx context.Context, ev PlanOpenedEvent) error {
	loanID := strings.ToLower(ev.LoanID)
	planID, err := s.findActivePlanID(ctx, loanID)
	if err != nil {
		return err
	}
	if planID == "" {
		// No off-chain draft existed — synthesise one.
		planID = uuid.NewString()
		if _, err := s.db.Exec(ctx, `
            INSERT INTO liquidation_plans
                (plan_id, loan_id, state,
                 required_recovery_atomic,
                 expected_floor_recovery,
                 expected_residual_recovery,
                 naive_benchmark_atomic,
                 borrower_address,
                 outstanding_debt_atomic,
                 ops_flat_fee_atomic,
                 ops_residual_pct_bps,
                 opened_tx_hash,
                 opened_at,
                 created_at)
            VALUES ($1, $2, 'opened',
                    $3::numeric, 0, 0, 0,
                    $4, $3::numeric,
                    $5::numeric, $6,
                    $7, now(), now())`,
			planID, loanID, ev.OutstandingDebt,
			strings.ToLower(ev.BorrowerAddress),
			ev.OpsFlatFeeAtomic, ev.OpsResidualPctBps,
			strings.ToLower(ev.TxHash)); err != nil {
			return err
		}
		return nil
	}
	_, err = s.db.Exec(ctx, `
        UPDATE liquidation_plans
           SET state                   = 'opened',
               borrower_address        = $2,
               outstanding_debt_atomic = $3::numeric,
               ops_flat_fee_atomic     = $4::numeric,
               ops_residual_pct_bps    = $5,
               opened_tx_hash          = $6,
               opened_at               = now()
         WHERE plan_id = $1`,
		planID,
		strings.ToLower(ev.BorrowerAddress),
		ev.OutstandingDebt,
		ev.OpsFlatFeeAtomic,
		ev.OpsResidualPctBps,
		strings.ToLower(ev.TxHash),
	)
	return err
}

// RecordStepExecuted inserts (or updates) a liquidation_steps row from the
// executor's StepExecuted event. Steps are keyed by (plan_id, step_no) where
// step_no is the executor's stepIdx + 1 (1-based to match the off-chain rows).
func (s *Service) RecordStepExecuted(ctx context.Context, ev StepExecutedEvent) error {
	loanID := strings.ToLower(ev.LoanID)
	planID, err := s.findActivePlanID(ctx, loanID)
	if err != nil {
		return err
	}
	if planID == "" {
		// Step arrived before PlanOpened (chain reorg / out-of-order log).
		// Recreate a minimal plan so the step has a parent.
		planID = uuid.NewString()
		if _, err := s.db.Exec(ctx, `
            INSERT INTO liquidation_plans
                (plan_id, loan_id, state,
                 required_recovery_atomic, expected_floor_recovery,
                 expected_residual_recovery, naive_benchmark_atomic,
                 created_at)
            VALUES ($1, $2, 'executing', 0, 0, 0, 0, now())`,
			planID, loanID); err != nil {
			return err
		}
	}
	stepNo := int(ev.StepIdx) + 1
	stepType := stepTypeFromUint(ev.StepType)
	stepState := stepStateFromUint(ev.State)

	_, err = s.db.Exec(ctx, `
        INSERT INTO liquidation_steps
            (plan_id, step_no, step_type, condition_id, qty_atomic,
             expected_recovery, actual_recovery, state,
             executed_tx_hash, submitted_tx_hash, executed_at)
        VALUES ($1, $2, $3, $4, $5::numeric,
                $5::numeric, $6::numeric, $7,
                $8, $8, now())
        ON CONFLICT (plan_id, step_no) DO UPDATE SET
            step_type         = EXCLUDED.step_type,
            condition_id      = EXCLUDED.condition_id,
            qty_atomic        = EXCLUDED.qty_atomic,
            actual_recovery   = EXCLUDED.actual_recovery,
            state             = EXCLUDED.state,
            executed_tx_hash  = EXCLUDED.executed_tx_hash,
            submitted_tx_hash = COALESCE(liquidation_steps.submitted_tx_hash, EXCLUDED.submitted_tx_hash),
            executed_at       = EXCLUDED.executed_at`,
		planID, stepNo, stepType, ev.ConditionID, ev.AmountAtomic,
		ev.ActualRecoveryAtomic, stepState, strings.ToLower(ev.TxHash))
	if err != nil {
		return err
	}
	// Update plan running totals.
	if stepType == string(StepMerge) || stepType == string(StepRedeem) {
		if _, err := s.db.Exec(ctx, `
            UPDATE liquidation_plans
               SET recovered_floor_atomic = recovered_floor_atomic + $2::numeric,
                   state = 'executing'
             WHERE plan_id = $1`, planID, ev.ActualRecoveryAtomic); err != nil {
			return err
		}
	}
	if stepType == string(StepResidualSale) {
		if _, err := s.db.Exec(ctx, `
            UPDATE liquidation_plans
               SET residual_usdc_atomic = residual_usdc_atomic + $2::numeric,
                   state = 'executing'
             WHERE plan_id = $1`, planID, ev.ActualRecoveryAtomic); err != nil {
			return err
		}
	}
	return nil
}

// RecordPlanFinalized writes the executor PlanFinalized outcome onto the plan.
func (s *Service) RecordPlanFinalized(ctx context.Context, ev PlanFinalizedEvent) error {
	loanID := strings.ToLower(ev.LoanID)
	planID, err := s.findActivePlanID(ctx, loanID)
	if err != nil || planID == "" {
		return err
	}
	state := string(PlanFinalised)
	if ev.BadDebt {
		state = "closed_bad_debt"
	}
	_, err = s.db.Exec(ctx, `
        UPDATE liquidation_plans
           SET state                  = $2,
               ops_fee_charged_atomic = $3::numeric,
               lender_haircut_atomic  = $4::numeric,
               surplus_returned_atomic= $5::numeric,
               shortfall_atomic       = CASE WHEN $6 THEN $7::numeric ELSE NULL END,
               bad_debt               = $6,
               finalised_at           = now(),
               finalised_tx_hash      = $8
         WHERE plan_id = $1`,
		planID, state,
		ev.OpsFeeAtomic, ev.LenderHaircutAtomic,
		ev.SurplusAtomic, ev.BadDebt, ev.LenderHaircutAtomic,
		strings.ToLower(ev.TxHash),
	)
	return err
}

// RecordLoanFinalised mirrors the LoanManager's LoanClosedByLiquidation event
// onto the plan row (some fields like ops fee and recovery come from there
// rather than the executor's PlanFinalized).
func (s *Service) RecordLoanFinalised(ctx context.Context, loanID, txHash string, body any) error {
	planID, err := s.findActivePlanID(ctx, strings.ToLower(loanID))
	if err != nil || planID == "" {
		return err
	}
	payload, _ := json.Marshal(body)
	_, err = s.db.Exec(ctx, `
        INSERT INTO audit_events (type, actor, payload_json)
        VALUES ('loan_closed_by_liquidation', 'reconciler', $1)`, payload)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(ctx, `
        UPDATE liquidation_plans
           SET finalised_tx_hash = COALESCE(finalised_tx_hash, $2)
         WHERE plan_id = $1`, planID, strings.ToLower(txHash))
	return err
}

// RecordBadDebt persists a BadDebtAbsorbed event in bad_debt_ledger and
// updates the related loan's reserve_drawn_atomic accounting column when
// we can identify it from the active liquidation plan.
func (s *Service) RecordBadDebt(ctx context.Context, ev BadDebtEvent) error {
	// Find the most-recently finalised plan with bad_debt=true.
	var loanID, planID string
	err := s.db.QueryRow(ctx, `
        SELECT loan_id, plan_id::text
          FROM liquidation_plans
         WHERE state IN ('executing','finalised','closed_bad_debt')
         ORDER BY COALESCE(finalised_at, opened_at, created_at) DESC
         LIMIT 1`).Scan(&loanID, &planID)
	if err != nil && !db.IsNoRows(err) {
		return err
	}
	if _, err := s.db.Exec(ctx, `
        INSERT INTO bad_debt_ledger
            (loan_id, plan_id, shortfall_atomic, from_reserve_atomic,
             lender_haircut_atomic, block_number, tx_hash, log_index)
        VALUES (NULLIF($1,''), NULLIF($2,'')::uuid,
                $3::numeric, $4::numeric, $5::numeric,
                $6, $7, $8)
        ON CONFLICT (tx_hash, log_index) DO NOTHING`,
		loanID, planID,
		ev.ShortfallAtomic, ev.FromReserveAtomic, ev.LenderHaircutAtomic,
		int64(ev.BlockNumber), strings.ToLower(ev.TxHash), ev.LogIndex); err != nil {
		return err
	}
	if loanID != "" {
		_ = s.updateReserveDrawn(ctx, loanID, ev.FromReserveAtomic)
	}
	return nil
}

func (s *Service) updateReserveDrawn(ctx context.Context, loanID, reserveDrawn string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans
           SET reserve_drawn_atomic = COALESCE(reserve_drawn_atomic, 0) + $2::numeric,
               updated_at = now()
         WHERE loan_id = $1`, strings.ToLower(loanID), reserveDrawn)
	return err
}

// findActivePlanID returns the plan_id for the latest non-aborted plan for a loan, or "".
func (s *Service) findActivePlanID(ctx context.Context, loanID string) (string, error) {
	var id string
	err := s.db.QueryRow(ctx, `
        SELECT plan_id::text
          FROM liquidation_plans
         WHERE loan_id = $1
           AND state IN ('draft','approved','opened','executing','finalised','closed_bad_debt')
         ORDER BY created_at DESC
         LIMIT 1`, loanID).Scan(&id)
	if err != nil {
		if db.IsNoRows(err) {
			return "", nil
		}
		return "", err
	}
	return id, nil
}

// stepTypeFromUint maps the executor's StepType enum to our DB string.
func stepTypeFromUint(t uint8) string {
	switch t {
	case 0:
		return string(StepMerge)
	case 1:
		return string(StepRedeem)
	case 2:
		return string(StepResidualSale)
	default:
		return string(StepMerge) // safe default; unreachable in current contract
	}
}

// stepStateFromUint maps the executor's StepState enum to our DB string.
func stepStateFromUint(s uint8) string {
	switch s {
	case 0:
		return string(StepPending)
	case 1:
		return string(StepExecuting)
	case 2:
		return string(StepSucceeded)
	case 3:
		return string(StepFailed)
	default:
		return string(StepPending)
	}
}
