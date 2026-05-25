package reconciler

import (
	"context"
	"math/big"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/keeperjobs"
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/liquidation"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/testdb"
)

// TestE2E_FullRepayLifecycle walks a happy-path repayment from open through
// successful repay. Touches:
//   - loans.UpsertLoan + reconciler.onLoanRepaid
//   - liquidation accounting columns are NULL (never triggered)
//   - loan_fee_ledger transitions: deferred → collected
//   - lender_positions update via Deposited
func TestE2E_FullRepayLifecycle(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()
	store := r.loans

	// 1) Lender deposits — triggers lender_positions row.
	lender := common.HexToAddress("0xCAFE000000000000000000000000000000000001")
	dep := packEvent(t, contracts.LendingPoolABI, "Deposited",
		[]common.Hash{addressTopic(lender.Hex())},
		big.NewInt(10_000_000_000),
		big.NewInt(10_000_000_000),
		big.NewInt(1_000_000_000_000_000_000),
	)
	dep.TxHash = common.HexToHash("0x" + strings.Repeat("1", 64))
	if err := r.handleLendingPoolEvent(ctx, dep); err != nil {
		t.Fatalf("Deposited: %v", err)
	}

	// 2) Borrower opens a loan (we seed it directly because onLoanOpened needs
	//    quote+chain wiring that's out of scope for an in-process e2e).
	loanID := loanIDHash("e1").Hex()
	seedLoanForReconciler(t, pool, loanID)
	if err := store.RecordOriginationFeeDeferred(ctx, loanID, "5000000"); err != nil {
		t.Fatalf("fee deferred: %v", err)
	}
	var status string
	_ = pool.QueryRow(ctx, `SELECT status FROM loan_fee_ledger WHERE loan_id=$1`, loanID).Scan(&status)
	if status != "deferred" {
		t.Errorf("expected deferred; got %q", status)
	}

	// 3) Borrower repays. Reconciler hears LoanRepaid → MarkRepaid + fee collected.
	repay := packEvent(t, contracts.LoanManagerABI, "LoanRepaid",
		[]common.Hash{loanIDHash("e1")},
		big.NewInt(105_000_000), big.NewInt(5_000_000),
	)
	repay.TxHash = common.HexToHash("0x" + strings.Repeat("2", 64))
	if err := r.handleLoanManagerEvent(ctx, repay); err != nil {
		t.Fatalf("LoanRepaid: %v", err)
	}
	got, _ := store.Get(ctx, loanID)
	if got.State != "closed_repaid" {
		t.Errorf("state = %q want closed_repaid", got.State)
	}

	_ = pool.QueryRow(ctx, `SELECT status FROM loan_fee_ledger WHERE loan_id=$1`, loanID).Scan(&status)
	if status != "collected" {
		t.Errorf("fee ledger status = %q want collected", status)
	}
}

// TestE2E_GracePeriodAndKeeperOverdueFlow drives:
//
//	open → matured → keeper.markOverdue → reconciler.onLoanOverdue → overdue
//
// This validates the off-chain trigger pathway and the on-chain echo back to
// the database. The keeper's wallet is faked; we then synthesise the on-chain
// LoanOverdue event the contract would emit.
func TestE2E_GracePeriodAndKeeperOverdueFlow(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()
	store := r.loans

	// 1) Open + immediately past maturity.
	loanID := loanIDHash("e2").Hex()
	rec := &loans.LoanRecord{
		LoanID: loanID, BorrowerAddress: borrower, State: "active",
		PrincipalAtomic: "100000000", FeeAtomic: "5000000",
		DebtAtMaturityAtomic: "105000000", OutstandingDebtAtomic: "105000000",
		SettlementAsset: "0xusdc",
		OpenedAt:        time.Now().Unix() - 7200,
		MaturityTs:      time.Now().Unix() - 600,
		CollateralHash:  "0x", PolicyVersion: 1, HealthFactor: "1.0",
	}
	if err := store.UpsertLoan(ctx, rec, 1, ""); err != nil {
		t.Fatalf("UpsertLoan: %v", err)
	}

	// 2) Keeper picks it up and "sends" markOverdue. Validate via fake sender.
	sender := &captureSender{}
	chain := &contracts.Client{LoanManager: common.HexToAddress("0xdeadbeef")}
	mc := keeperjobs.NewMaturityChecker(pool, chain, store, sender, zap.NewNop())
	stats, err := mc.Tick(ctx)
	if err != nil {
		t.Fatalf("keeper Tick: %v", err)
	}
	if stats.MarkedOverdue != 1 {
		t.Errorf("MarkedOverdue = %d", stats.MarkedOverdue)
	}
	if len(sender.methods) != 1 || sender.methods[0] != "markOverdue" {
		t.Errorf("unexpected calls: %v", sender.methods)
	}

	// 3) Reconciler hears the on-chain LoanOverdue event.
	now := time.Now().Unix()
	grace := big.NewInt(now + 172800)
	ev := packEvent(t, contracts.LoanManagerABI, "LoanOverdue",
		[]common.Hash{loanIDHash("e2")},
		uint64(now-600), grace,
	)
	ev.TxHash = common.HexToHash("0x" + strings.Repeat("3", 64))
	if err := r.onLoanOverdue(ctx, ev); err != nil {
		t.Fatalf("onLoanOverdue: %v", err)
	}
	got, _ := store.Get(ctx, loanID)
	if got.State != "overdue" {
		t.Errorf("state = %q want overdue", got.State)
	}
	if got.GracePeriodEndsAt == nil || *got.GracePeriodEndsAt != grace.Int64() {
		t.Errorf("grace end mismatch: %v", got.GracePeriodEndsAt)
	}
}

// TestE2E_FullLiquidationLifecycle_WithBadDebt drives the entire executor
// flow end-to-end: PlanOpened → multiple StepExecuted → PlanFinalized →
// BadDebtAbsorbed → LoanClosedByLiquidation. Validates that:
//   - loan moves to closed_bad_debt
//   - liquidation_plans accumulates running totals across steps
//   - bad_debt_ledger row appears with correct linkage
//   - reserve_drawn_atomic is updated on loans
func TestE2E_FullLiquidationLifecycle_WithBadDebt(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()
	store := r.loans

	loanID := loanIDHash("e3").Hex()
	rec := &loans.LoanRecord{
		LoanID: loanID, BorrowerAddress: borrower, State: "active",
		PrincipalAtomic: "100000000", FeeAtomic: "5000000",
		DebtAtMaturityAtomic: "105000000", OutstandingDebtAtomic: "105000000",
		SettlementAsset: "0xusdc",
		OpenedAt:        time.Now().Unix() - 86400,
		MaturityTs:      time.Now().Unix() - 7200,
		CollateralHash:  "0x", PolicyVersion: 1, HealthFactor: "0.6",
	}
	if err := store.UpsertLoan(ctx, rec, 1, ""); err != nil {
		t.Fatalf("UpsertLoan: %v", err)
	}
	if err := store.MarkOverdue(ctx, loanID,
		time.Now().Unix()-7200, time.Now().Unix()-60, 1); err != nil {
		t.Fatalf("MarkOverdue: %v", err)
	}
	if err := store.MarkLiquidationTriggered(ctx, loanID, time.Now().Unix(), 2); err != nil {
		t.Fatalf("MarkLiquidationTriggered: %v", err)
	}

	// Plan opens with full debt + flat fee.
	planOpen := packEvent(t, contracts.LiquidationExecutorABI, "PlanOpened",
		[]common.Hash{loanIDHash("e3"), addressTopic(borrower)},
		big.NewInt(105_000_000), big.NewInt(500_000), big.NewInt(500),
		big.NewInt(time.Now().Unix()))
	if err := r.onPlanOpened(ctx, planOpen); err != nil {
		t.Fatalf("onPlanOpened: %v", err)
	}

	// Step 1: merge 60 USDC.
	var condID [32]byte
	condID[31] = 0x42
	stepMerge := packEvent(t, contracts.LiquidationExecutorABI, "StepExecuted",
		[]common.Hash{loanIDHash("e3"), uintTopic(0)},
		uint8(0), condID, big.NewInt(60_000_000), big.NewInt(60_000_000), uint8(2))
	stepMerge.TxHash = common.HexToHash("0x" + strings.Repeat("a", 64))
	stepMerge.Index = 0
	if err := r.onStepExecuted(ctx, stepMerge); err != nil {
		t.Fatalf("step merge: %v", err)
	}

	// Step 2: residual sale recovers 9 USDC (poor pricing).
	stepResid := packEvent(t, contracts.LiquidationExecutorABI, "StepExecuted",
		[]common.Hash{loanIDHash("e3"), uintTopic(1)},
		uint8(2), condID, big.NewInt(40_000_000), big.NewInt(9_000_000), uint8(2))
	stepResid.TxHash = common.HexToHash("0x" + strings.Repeat("b", 64))
	stepResid.Index = 1
	if err := r.onStepExecuted(ctx, stepResid); err != nil {
		t.Fatalf("step residual: %v", err)
	}

	// PlanFinalized: total 69M, debt was 105M, lender haircut 36M, badDebt=true.
	planFin := packEvent(t, contracts.LiquidationExecutorABI, "PlanFinalized",
		[]common.Hash{loanIDHash("e3")},
		big.NewInt(69_000_000),
		big.NewInt(500_000),
		big.NewInt(0),
		big.NewInt(36_000_000),
		true,
	)
	planFin.TxHash = common.HexToHash("0x" + strings.Repeat("c", 64))
	if err := r.onPlanFinalized(ctx, planFin); err != nil {
		t.Fatalf("planFin: %v", err)
	}

	// LendingPool emits BadDebtAbsorbed in the same tx.
	bd := packEvent(t, contracts.LendingPoolABI, "BadDebtAbsorbed",
		nil,
		big.NewInt(36_000_000), big.NewInt(10_000_000), big.NewInt(26_000_000),
	)
	bd.TxHash = common.HexToHash("0x" + strings.Repeat("d", 64))
	if err := r.handleLendingPoolEvent(ctx, bd); err != nil {
		t.Fatalf("bad debt: %v", err)
	}

	// LoanManager emits LoanClosedByLiquidation with the final outcome.
	closeEv := packEvent(t, contracts.LoanManagerABI, "LoanClosedByLiquidation",
		[]common.Hash{loanIDHash("e3")},
		big.NewInt(69_000_000),
		big.NewInt(500_000),
		big.NewInt(0),
		big.NewInt(36_000_000),
		true,
	)
	closeEv.TxHash = common.HexToHash("0x" + strings.Repeat("e", 64))
	if err := r.onLoanClosedByLiquidation(ctx, closeEv); err != nil {
		t.Fatalf("loan close: %v", err)
	}

	// Final assertions.
	got, _ := store.Get(ctx, loanID)
	if got.State != "closed_bad_debt" {
		t.Errorf("state = %q want closed_bad_debt", got.State)
	}
	if !got.BadDebt {
		t.Errorf("badDebt flag missing")
	}
	if got.LenderHaircutAtomic == nil || *got.LenderHaircutAtomic != "36000000" {
		t.Errorf("haircut = %v", got.LenderHaircutAtomic)
	}
	if got.ReserveDrawnAtomic == nil || *got.ReserveDrawnAtomic != "10000000" {
		t.Errorf("reserveDrawn = %v", got.ReserveDrawnAtomic)
	}

	// Plan running totals.
	var floor, residual, planState string
	var badDebt bool
	_ = pool.QueryRow(ctx, `
        SELECT recovered_floor_atomic::text, residual_usdc_atomic::text,
               state, bad_debt
          FROM liquidation_plans WHERE loan_id=$1`,
		strings.ToLower(loanID)).Scan(&floor, &residual, &planState, &badDebt)
	if floor != "60000000" {
		t.Errorf("plan recovered_floor = %q", floor)
	}
	if residual != "9000000" {
		t.Errorf("plan residual = %q", residual)
	}
	if planState != "closed_bad_debt" {
		t.Errorf("plan state = %q", planState)
	}
	if !badDebt {
		t.Errorf("plan badDebt flag missing")
	}

	// bad_debt_ledger linked to loan + plan.
	var linkedLoan string
	if err := pool.QueryRow(ctx,
		`SELECT loan_id FROM bad_debt_ledger WHERE tx_hash=$1`,
		strings.ToLower(bd.TxHash.Hex())).Scan(&linkedLoan); err != nil {
		t.Fatalf("ledger scan: %v", err)
	}
	if linkedLoan != strings.ToLower(loanID) {
		t.Errorf("ledger loan = %q want %q", linkedLoan, strings.ToLower(loanID))
	}
}

// TestE2E_GraceWindowRepay verifies that an overdue loan still successfully
// closes when LoanRepaid arrives inside the grace window. Mirrors the
// frontend "repay during grace" flow.
func TestE2E_GraceWindowRepay(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	loanID := loanIDHash("e4").Hex()
	seedLoanForReconciler(t, pool, loanID)
	if err := r.loans.MarkOverdue(ctx, loanID,
		time.Now().Unix()-3600, time.Now().Unix()+3600, 99); err != nil {
		t.Fatalf("MarkOverdue: %v", err)
	}

	repay := packEvent(t, contracts.LoanManagerABI, "LoanRepaid",
		[]common.Hash{loanIDHash("e4")},
		big.NewInt(105_000_000), big.NewInt(5_000_000),
	)
	repay.TxHash = common.HexToHash("0x" + strings.Repeat("4", 64))
	if err := r.handleLoanManagerEvent(ctx, repay); err != nil {
		t.Fatalf("LoanRepaid: %v", err)
	}
	got, _ := r.loans.Get(ctx, loanID)
	if got.State != "closed_repaid" {
		t.Errorf("grace repay state = %q want closed_repaid", got.State)
	}
}

// ─────── shared test plumbing ───────

type captureSender struct {
	mu      sync.Mutex
	methods []string
}

func (c *captureSender) SendCall(_ context.Context, _ common.Address, _ abi.ABI, method string, _ ...any) (common.Hash, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.methods = append(c.methods, method)
	var h common.Hash
	h[31] = byte(len(c.methods))
	return h, nil
}

// silence unused imports for compile-time stability of this file.
var _ types.Log
var _ *lendingpool.Service
var _ *liquidation.Service
var _ *db.Pool
