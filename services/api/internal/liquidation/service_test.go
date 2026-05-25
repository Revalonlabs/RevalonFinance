package liquidation

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/testdb"
)

// ───────────────── pure helpers ─────────────────

func TestStepTypeFromUint(t *testing.T) {
	t.Parallel()
	cases := map[uint8]string{
		0:   string(StepMerge),
		1:   string(StepRedeem),
		2:   string(StepResidualSale),
		99:  string(StepMerge), // unknown → safe default
		255: string(StepMerge),
	}
	for in, want := range cases {
		if got := stepTypeFromUint(in); got != want {
			t.Errorf("stepTypeFromUint(%d) = %q want %q", in, got, want)
		}
	}
}

func TestStepStateFromUint(t *testing.T) {
	t.Parallel()
	cases := map[uint8]string{
		0:   string(StepPending),
		1:   string(StepExecuting),
		2:   string(StepSucceeded),
		3:   string(StepFailed),
		4:   string(StepPending), // unknown → safe default
		255: string(StepPending),
	}
	for in, want := range cases {
		if got := stepStateFromUint(in); got != want {
			t.Errorf("stepStateFromUint(%d) = %q want %q", in, got, want)
		}
	}
}

// ───────────────── DB integration ─────────────────

const borrower = "0x2222222222222222222222222222222222222222"

func loanID(suffix string) string {
	full := "0x" + strings.Repeat("0", 64)
	full = full[:len(full)-len(suffix)] + suffix
	return strings.ToLower(full)
}

func newLoan(suffix string, state string) *loans.LoanRecord {
	return &loans.LoanRecord{
		LoanID:                loanID(suffix),
		BorrowerAddress:       borrower,
		State:                 state,
		PrincipalAtomic:       "100000000",
		FeeAtomic:             "5000000",
		DebtAtMaturityAtomic:  "105000000",
		OutstandingDebtAtomic: "105000000",
		SettlementAsset:       "0xusdc",
		OpenedAt:              time.Now().Unix() - 7200,
		MaturityTs:            time.Now().Unix() + 1800,
		CollateralHash:        "0x" + strings.Repeat("ab", 32),
		PolicyVersion:         1,
		HealthFactor:          "1.40000000",
	}
}

func seedLoan(t *testing.T, ctx context.Context, pool *db.Pool, l *loans.LoanRecord) {
	t.Helper()
	store := loans.NewStore(pool)
	if err := store.UpsertLoan(ctx, l, 100, ""); err != nil {
		t.Fatalf("UpsertLoan: %v", err)
	}
}

func TestService_GeneratePlan_GeneratesAndPersists(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	ctx := context.Background()

	l := newLoan("a1", "active")
	seedLoan(t, ctx, pool, l)
	if err := loanStore.UpsertCollateral(ctx, l.LoanID, []loans.CollateralLeg{
		{
			ConditionID:      "0xCond1",
			YesTokenID:       "1",
			NoTokenID:        "2",
			YesQtyAtomic:     "300000000",
			NoQtyAtomic:      "100000000",
			FloorPairsAtomic: "100000000", // 100 USDC merge
			ResidualAtomic:   "200000000", // 200 USDC residual YES
			ResidualSide:     "YES",
			Source:           "polymarket",
		},
	}); err != nil {
		t.Fatalf("seed collateral: %v", err)
	}

	plan, err := svc.GeneratePlan(ctx, l.LoanID)
	if err != nil {
		t.Fatalf("GeneratePlan: %v", err)
	}
	if plan.State != string(PlanDraft) {
		t.Errorf("state = %q", plan.State)
	}
	if plan.ExpectedFloorRecoveryAtomic != "100000000" {
		t.Errorf("expectedFloor = %q", plan.ExpectedFloorRecoveryAtomic)
	}
	// residual at 50% mid: 200 × 0.5 = 100 USDC.
	if plan.ExpectedResidualRecoveryAtomic != "100000000" {
		t.Errorf("expectedResidual = %q", plan.ExpectedResidualRecoveryAtomic)
	}
	// naive: 100 floor + (200 × 0.30) = 160
	if plan.NaiveBenchmarkAtomic != "160000000" {
		t.Errorf("naive = %q", plan.NaiveBenchmarkAtomic)
	}
	if len(plan.Steps) != 2 {
		t.Errorf("expected 2 steps; got %d", len(plan.Steps))
	}

	got, err := svc.Get(ctx, plan.PlanID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if len(got.Steps) != 2 {
		t.Errorf("expected 2 steps in DB; got %d", len(got.Steps))
	}

	// Active filter rejects non-active loans.
	closed := newLoan("a2", "closed_repaid")
	seedLoan(t, ctx, pool, closed)
	if _, err := svc.GeneratePlan(ctx, closed.LoanID); err == nil {
		t.Errorf("expected error generating plan for closed loan")
	}
}

func TestService_Approve_FlipsState(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	ctx := context.Background()

	l := newLoan("b1", "active")
	seedLoan(t, ctx, pool, l)
	_ = loanStore.UpsertCollateral(ctx, l.LoanID, []loans.CollateralLeg{
		{
			ConditionID:      "0xc",
			YesTokenID:       "1",
			NoTokenID:        "2",
			YesQtyAtomic:     "0",
			NoQtyAtomic:      "100000000",
			FloorPairsAtomic: "100000000",
			ResidualAtomic:   "0",
			Source:           "polymarket",
		},
	})
	plan, err := svc.GeneratePlan(ctx, l.LoanID)
	if err != nil {
		t.Fatal(err)
	}

	updated, err := svc.Approve(ctx, plan.PlanID, "admin@example.com")
	if err != nil {
		t.Fatalf("Approve: %v", err)
	}
	if updated.State != "approved" {
		t.Errorf("state = %q", updated.State)
	}

	// MarkStepExecuted writes actual_recovery.
	if err := svc.MarkStepExecuted(ctx, plan.PlanID, 1, "0xStepTx", "98000000"); err != nil {
		t.Fatalf("MarkStepExecuted: %v", err)
	}
	got, _ := svc.Get(ctx, plan.PlanID)
	if len(got.Steps) == 0 || got.Steps[0].ActualRecoveryAtomic != "98000000" {
		t.Errorf("step actual recovery = %v", got.Steps)
	}

	// Finalise.
	if err := svc.Finalise(ctx, plan.PlanID, "0", "7000000"); err != nil {
		t.Fatalf("Finalise: %v", err)
	}
	got, _ = svc.Get(ctx, plan.PlanID)
	if got.State != "finalised" {
		t.Errorf("state after finalise = %q", got.State)
	}
}

func TestService_RecordPlanOpened_SynthesiseOrPromote(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	ctx := context.Background()

	l := newLoan("c1", "active")
	seedLoan(t, ctx, pool, l)

	// 1) No off-chain draft — recorder synthesises a fresh row.
	ev := PlanOpenedEvent{
		LoanID:            l.LoanID,
		BorrowerAddress:   borrower,
		OutstandingDebt:   "105000000",
		OpsFlatFeeAtomic:  "500000",
		OpsResidualPctBps: 500,
		TxHash:            "0xOpen",
		BlockNumber:       111,
	}
	if err := svc.RecordPlanOpened(ctx, ev); err != nil {
		t.Fatalf("RecordPlanOpened (synth): %v", err)
	}
	var state string
	if err := pool.QueryRow(ctx,
		`SELECT state FROM liquidation_plans WHERE loan_id=$1`, l.LoanID).Scan(&state); err != nil {
		t.Fatalf("scan: %v", err)
	}
	if state != "opened" {
		t.Errorf("synth state = %q", state)
	}

	// 2) Pre-existing draft on a different loan — recorder updates it.
	l2 := newLoan("c2", "active")
	seedLoan(t, ctx, pool, l2)
	_ = loanStore.UpsertCollateral(ctx, l2.LoanID, []loans.CollateralLeg{{
		ConditionID:      "0xc",
		YesTokenID:       "1",
		NoTokenID:        "2",
		YesQtyAtomic:     "0",
		NoQtyAtomic:      "100000000",
		FloorPairsAtomic: "100000000",
		ResidualAtomic:   "0",
		Source:           "polymarket",
	}})
	draft, _ := svc.GeneratePlan(ctx, l2.LoanID)
	ev2 := ev
	ev2.LoanID = l2.LoanID
	ev2.TxHash = "0xOpen2"
	if err := svc.RecordPlanOpened(ctx, ev2); err != nil {
		t.Fatalf("RecordPlanOpened (promote): %v", err)
	}
	var s2, hash string
	if err := pool.QueryRow(ctx, `
        SELECT state, opened_tx_hash FROM liquidation_plans WHERE plan_id=$1`, draft.PlanID).
		Scan(&s2, &hash); err != nil {
		t.Fatalf("scan promote: %v", err)
	}
	if s2 != "opened" {
		t.Errorf("promoted state = %q", s2)
	}
	if !strings.EqualFold(hash, "0xOpen2") {
		t.Errorf("opened_tx_hash = %q", hash)
	}
}

func TestService_RecordStepExecuted_BothPaths(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	ctx := context.Background()

	// Path A: Step arrives BEFORE plan opens → service creates minimal plan.
	l := newLoan("d1", "active")
	seedLoan(t, ctx, pool, l)
	merge := StepExecutedEvent{
		LoanID:               l.LoanID,
		StepIdx:              0,
		StepType:             0, // merge
		ConditionID:          "0xCond",
		AmountAtomic:         "10000000",
		ActualRecoveryAtomic: "10000000",
		State:                2, // succeeded
		TxHash:               "0xMerge",
		BlockNumber:          200,
	}
	if err := svc.RecordStepExecuted(ctx, merge); err != nil {
		t.Fatalf("RecordStepExecuted (preplan): %v", err)
	}
	var state string
	var floor string
	if err := pool.QueryRow(ctx, `
        SELECT state, recovered_floor_atomic::text FROM liquidation_plans WHERE loan_id=$1`,
		l.LoanID).Scan(&state, &floor); err != nil {
		t.Fatalf("scan plan: %v", err)
	}
	if state != "executing" {
		t.Errorf("state = %q want executing", state)
	}
	if floor != "10000000" {
		t.Errorf("floor running total = %q", floor)
	}

	// Path B: Residual sale on the same plan updates residual_usdc total.
	residual := StepExecutedEvent{
		LoanID:               l.LoanID,
		StepIdx:              1,
		StepType:             2, // residual_sale
		ConditionID:          "0xCond",
		AmountAtomic:         "20000000",
		ActualRecoveryAtomic: "8000000",
		State:                2,
		TxHash:               "0xResid",
		BlockNumber:          201,
	}
	if err := svc.RecordStepExecuted(ctx, residual); err != nil {
		t.Fatalf("RecordStepExecuted (residual): %v", err)
	}
	var residTotal string
	_ = pool.QueryRow(ctx,
		`SELECT residual_usdc_atomic::text FROM liquidation_plans WHERE loan_id=$1`, l.LoanID).
		Scan(&residTotal)
	if residTotal != "8000000" {
		t.Errorf("residual total = %q", residTotal)
	}

	// Idempotency: replay the same step → no duplicate row, no double-counted total.
	if err := svc.RecordStepExecuted(ctx, residual); err != nil {
		t.Fatalf("replay: %v", err)
	}
	var stepCount int
	_ = pool.QueryRow(ctx,
		`SELECT count(*) FROM liquidation_steps WHERE step_no=2`).Scan(&stepCount)
	if stepCount != 1 {
		t.Errorf("expected 1 step row after replay; got %d", stepCount)
	}
}

func TestService_RecordPlanFinalized_BothPathsAndIdempotent(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	ctx := context.Background()

	l := newLoan("e1", "active")
	seedLoan(t, ctx, pool, l)
	_ = svc.RecordPlanOpened(ctx, PlanOpenedEvent{
		LoanID: l.LoanID, BorrowerAddress: borrower,
		OutstandingDebt: "105000000", OpsFlatFeeAtomic: "500000",
		OpsResidualPctBps: 500, TxHash: "0xOpen", BlockNumber: 1,
	})

	// Happy finalise.
	if err := svc.RecordPlanFinalized(ctx, PlanFinalizedEvent{
		LoanID:               l.LoanID,
		TotalRecoveredAtomic: "108000000",
		OpsFeeAtomic:         "500000",
		SurplusAtomic:        "2500000",
		LenderHaircutAtomic:  "0",
		BadDebt:              false,
		TxHash:               "0xFin",
		BlockNumber:          2,
	}); err != nil {
		t.Fatalf("RecordPlanFinalized: %v", err)
	}
	var state, opsFee, surplus, finTx string
	_ = pool.QueryRow(ctx, `
        SELECT state, ops_fee_charged_atomic::text, surplus_returned_atomic::text, finalised_tx_hash
          FROM liquidation_plans WHERE loan_id=$1`, l.LoanID).
		Scan(&state, &opsFee, &surplus, &finTx)
	if state != "finalised" {
		t.Errorf("state = %q", state)
	}
	if opsFee != "500000" || surplus != "2500000" {
		t.Errorf("fees recorded badly: %q/%q", opsFee, surplus)
	}
	if !strings.EqualFold(finTx, "0xFin") {
		t.Errorf("fin tx = %q", finTx)
	}

	// Bad-debt finalise on a 2nd plan.
	l2 := newLoan("e2", "active")
	seedLoan(t, ctx, pool, l2)
	_ = svc.RecordPlanOpened(ctx, PlanOpenedEvent{
		LoanID: l2.LoanID, BorrowerAddress: borrower,
		OutstandingDebt: "105000000", OpsFlatFeeAtomic: "500000",
		OpsResidualPctBps: 500, TxHash: "0xOpen2", BlockNumber: 3,
	})
	if err := svc.RecordPlanFinalized(ctx, PlanFinalizedEvent{
		LoanID:               l2.LoanID,
		TotalRecoveredAtomic: "70000000",
		OpsFeeAtomic:         "500000",
		SurplusAtomic:        "0",
		LenderHaircutAtomic:  "35000000",
		BadDebt:              true,
		TxHash:               "0xFin2",
		BlockNumber:          4,
	}); err != nil {
		t.Fatalf("bad debt finalise: %v", err)
	}
	var state2 string
	var badDebt bool
	_ = pool.QueryRow(ctx, `
        SELECT state, bad_debt FROM liquidation_plans WHERE loan_id=$1`, l2.LoanID).
		Scan(&state2, &badDebt)
	if state2 != "closed_bad_debt" || !badDebt {
		t.Errorf("bad debt finalise: state=%q badDebt=%v", state2, badDebt)
	}

	// Finalising a non-existent plan is a no-op (no panic).
	if err := svc.RecordPlanFinalized(ctx, PlanFinalizedEvent{
		LoanID: "0x" + strings.Repeat("d", 64),
	}); err != nil {
		t.Errorf("no-op finalise errored: %v", err)
	}
}

func TestService_RecordBadDebt_LinksToLatestPlan(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	ctx := context.Background()

	// No plans at all → still writes into bad_debt_ledger with NULL loan/plan.
	if err := svc.RecordBadDebt(ctx, BadDebtEvent{
		ShortfallAtomic:     "100",
		FromReserveAtomic:   "100",
		LenderHaircutAtomic: "0",
		BlockNumber:         42,
		TxHash:              "0xBd0",
		LogIndex:            0,
	}); err != nil {
		t.Fatalf("RecordBadDebt empty: %v", err)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM bad_debt_ledger WHERE tx_hash=$1`,
		"0xbd0").Scan(&n)
	if n != 1 {
		t.Errorf("expected 1 ledger row; got %d", n)
	}

	// With a finalised plan in place: ledger row links loan_id, and reserve_drawn is summed.
	l := newLoan("f1", "active")
	seedLoan(t, ctx, pool, l)
	_ = svc.RecordPlanOpened(ctx, PlanOpenedEvent{
		LoanID: l.LoanID, BorrowerAddress: borrower,
		OutstandingDebt: "105000000", OpsFlatFeeAtomic: "500000",
		OpsResidualPctBps: 500, TxHash: "0xOpen", BlockNumber: 1,
	})
	_ = svc.RecordPlanFinalized(ctx, PlanFinalizedEvent{
		LoanID: l.LoanID, TotalRecoveredAtomic: "70000000",
		OpsFeeAtomic: "500000", SurplusAtomic: "0",
		LenderHaircutAtomic: "34500000", BadDebt: true,
		TxHash: "0xFin", BlockNumber: 2,
	})
	if err := svc.RecordBadDebt(ctx, BadDebtEvent{
		ShortfallAtomic:     "34500000",
		FromReserveAtomic:   "10000000",
		LenderHaircutAtomic: "24500000",
		BlockNumber:         50,
		TxHash:              "0xBd1",
		LogIndex:            0,
	}); err != nil {
		t.Fatalf("RecordBadDebt linked: %v", err)
	}
	var linkedLoan string
	_ = pool.QueryRow(ctx,
		`SELECT loan_id FROM bad_debt_ledger WHERE tx_hash=$1`, "0xbd1").Scan(&linkedLoan)
	if linkedLoan != l.LoanID {
		t.Errorf("linked loan = %q want %q", linkedLoan, l.LoanID)
	}
	// reserve_drawn_atomic on loans should equal the from_reserve amount.
	var drawn string
	_ = pool.QueryRow(ctx,
		`SELECT reserve_drawn_atomic::text FROM loans WHERE loan_id=$1`, l.LoanID).Scan(&drawn)
	if drawn != "10000000" {
		t.Errorf("reserve drawn = %q", drawn)
	}

	// Idempotency: replay same tx_hash + log_index → ignored.
	if err := svc.RecordBadDebt(ctx, BadDebtEvent{
		ShortfallAtomic: "34500000", FromReserveAtomic: "10000000",
		LenderHaircutAtomic: "24500000", BlockNumber: 50,
		TxHash: "0xBd1", LogIndex: 0,
	}); err != nil {
		t.Fatalf("replay: %v", err)
	}
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM bad_debt_ledger WHERE tx_hash=$1`,
		"0xbd1").Scan(&n)
	if n != 1 {
		t.Errorf("replay produced duplicate ledger; count=%d", n)
	}
}

func TestService_RecordLoanFinalised_NoOpWithoutPlan(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	ctx := context.Background()

	if err := svc.RecordLoanFinalised(ctx, "0x"+strings.Repeat("0", 64), "0xTx", struct{}{}); err != nil {
		t.Errorf("expected silent no-op; got %v", err)
	}

	// With a plan: writes audit + sets finalised_tx_hash if blank.
	l := newLoan("g1", "active")
	seedLoan(t, ctx, pool, l)
	_ = svc.RecordPlanOpened(ctx, PlanOpenedEvent{
		LoanID: l.LoanID, BorrowerAddress: borrower,
		OutstandingDebt: "105000000", OpsFlatFeeAtomic: "500000",
		OpsResidualPctBps: 500, TxHash: "0xOpen", BlockNumber: 1,
	})
	if err := svc.RecordLoanFinalised(ctx, l.LoanID, "0xLoanClose", map[string]any{"x": 1}); err != nil {
		t.Fatalf("RecordLoanFinalised: %v", err)
	}
	var audit int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM audit_events WHERE type='loan_closed_by_liquidation'`).
		Scan(&audit)
	if audit != 1 {
		t.Errorf("audit count = %d", audit)
	}
}

func TestService_findActivePlanID_NoPlanReturnsEmpty(t *testing.T) {
	pool := testdb.Open(t)
	loanStore := loans.NewStore(pool)
	svc := NewService(pool, loanStore)
	id, err := svc.findActivePlanID(context.Background(), "0xabsent")
	if err != nil {
		t.Fatalf("err: %v", err)
	}
	if id != "" {
		t.Errorf("expected empty; got %q", id)
	}

	// DB error path: close pool.
	pool.Close()
	if _, err := svc.findActivePlanID(context.Background(), "0xabsent"); err == nil {
		t.Errorf("expected error on closed pool")
	}
}

// Reference db package to suppress unused import warnings if any.
var _ = db.IsNoRows

func TestService_Approve_DBErrorsPropagate(t *testing.T) {
	pool := testdb.Open(t)
	svc := NewService(pool, loans.NewStore(pool))
	pool.Close()
	if _, err := svc.Approve(context.Background(), "no-such-id", "actor"); err == nil {
		t.Errorf("expected error on closed pool")
	}
}

func TestService_Get_NonExistentReturnsErr(t *testing.T) {
	pool := testdb.Open(t)
	svc := NewService(pool, loans.NewStore(pool))
	if _, err := svc.Get(context.Background(), "00000000-0000-0000-0000-000000000000"); err == nil {
		t.Errorf("expected error for missing plan")
	}
}

func TestService_GeneratePlan_BadLoanRecord(t *testing.T) {
	pool := testdb.Open(t)
	svc := NewService(pool, loans.NewStore(pool))
	if _, err := svc.GeneratePlan(context.Background(), "0xMissing"); err == nil {
		t.Errorf("expected error: loan not found")
	}
}

func TestService_RecordStepExecuted_DBErrorPath(t *testing.T) {
	pool := testdb.Open(t)
	svc := NewService(pool, loans.NewStore(pool))
	pool.Close()
	err := svc.RecordStepExecuted(context.Background(), StepExecutedEvent{
		LoanID: "0xabc", StepIdx: 0, StepType: 0, ConditionID: "0x", State: 2,
		AmountAtomic: "0", ActualRecoveryAtomic: "0",
	})
	if err == nil {
		t.Errorf("expected error on closed pool")
	}
}

func TestService_RecordPlanOpened_DBErrorPath(t *testing.T) {
	pool := testdb.Open(t)
	svc := NewService(pool, loans.NewStore(pool))
	pool.Close()
	if err := svc.RecordPlanOpened(context.Background(), PlanOpenedEvent{
		LoanID: "0xabc", OutstandingDebt: "0", OpsFlatFeeAtomic: "0",
	}); err == nil {
		t.Errorf("expected error on closed pool")
	}
}

func TestService_RecordBadDebt_DBErrorPath(t *testing.T) {
	pool := testdb.Open(t)
	svc := NewService(pool, loans.NewStore(pool))
	pool.Close()
	if err := svc.RecordBadDebt(context.Background(), BadDebtEvent{
		ShortfallAtomic: "1", FromReserveAtomic: "1", LenderHaircutAtomic: "0",
		BlockNumber: 1, TxHash: "0xx", LogIndex: 0,
	}); err == nil {
		t.Errorf("expected error on closed pool")
	}
}

// ─── Closed-pool error wraps on the remaining write paths ───

func TestService_OtherWrites_OnClosedPool(t *testing.T) {
	pool := testdb.Open(t)
	svc := NewService(pool, loans.NewStore(pool))
	pool.Close()
	ctx := context.Background()

	if _, err := svc.GeneratePlan(ctx, "0xabsent"); err == nil {
		t.Errorf("GeneratePlan expected err on closed pool")
	}
	if err := svc.MarkStepExecuted(ctx, "p1", 1, "0xtx", "0"); err == nil {
		t.Errorf("MarkStepExecuted expected err on closed pool")
	}
	if err := svc.Finalise(ctx, "p1", "0", "0"); err == nil {
		t.Errorf("Finalise expected err on closed pool")
	}
	if err := svc.RecordPlanFinalized(ctx, PlanFinalizedEvent{
		LoanID: "0xabc", OpsFeeAtomic: "0", LenderHaircutAtomic: "0", SurplusAtomic: "0",
	}); err == nil {
		t.Errorf("RecordPlanFinalized expected err on closed pool")
	}
	if err := svc.RecordLoanFinalised(ctx, "0xabc", "0xtx", map[string]any{}); err == nil {
		t.Errorf("RecordLoanFinalised expected err on closed pool")
	}
	if err := svc.updateReserveDrawn(ctx, "0xabc", "1"); err == nil {
		t.Errorf("updateReserveDrawn expected err on closed pool")
	}
}
