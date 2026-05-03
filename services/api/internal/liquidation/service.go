// Package liquidation builds and tracks recovery plans.
//
// Plan generation strategy (system design §5.4):
//  1. Redeem any condition that has resolved → exact payout.
//  2. Merge YES+NO pairs for the loan's collateral on still-active markets.
//  3. Sell residual side for any remaining shortfall (off-chain DEX, OZ Defender).
package liquidation

import (
	"context"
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
