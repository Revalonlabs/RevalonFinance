package reconciler

import (
	"context"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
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
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/liquidation"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/testdb"
)

// ───────────────── test fixtures ─────────────────

const borrower = "0x4444444444444444444444444444444444444444"

func loanIDHash(suffix string) common.Hash {
	full := "0x" + strings.Repeat("0", 64)
	full = full[:len(full)-len(suffix)] + suffix
	return common.HexToHash(full)
}

func addressTopic(a string) common.Hash {
	return common.BytesToHash(common.HexToAddress(a).Bytes())
}

func uintTopic(n uint64) common.Hash {
	return common.BigToHash(new(big.Int).SetUint64(n))
}

func seedLoanForReconciler(t *testing.T, pool *db.Pool, loanIDHex string) {
	t.Helper()
	rec := &loans.LoanRecord{
		LoanID: loanIDHex, BorrowerAddress: borrower, State: "active",
		PrincipalAtomic: "100000000", FeeAtomic: "5000000",
		DebtAtMaturityAtomic: "105000000", OutstandingDebtAtomic: "105000000",
		SettlementAsset: "0xusdc",
		OpenedAt:        time.Now().Unix() - 7200,
		MaturityTs:      time.Now().Unix() + 1800,
		CollateralHash:  "0x", PolicyVersion: 1, HealthFactor: "1.0",
	}
	if err := loans.NewStore(pool).UpsertLoan(context.Background(), rec, 1, ""); err != nil {
		t.Fatalf("upsert loan: %v", err)
	}
}

// newReconciler wires a Reconciler against the test DB. quotes is nil; the
// handlers we exercise here don't touch it.
func newReconciler(t *testing.T, pool *db.Pool) *Reconciler {
	t.Helper()
	loanStore := loans.NewStore(pool)
	liqSvc := liquidation.NewService(pool, loanStore)
	poolSvc := lendingpool.NewService(pool, &contracts.Client{})
	return &Reconciler{
		loans:          loanStore,
		liquidation:    liqSvc,
		pool:           poolSvc,
		log:            zap.NewNop(),
		chain:          &contracts.Client{},
		pollInterval:   defaultPollInterval,
		poolSyncEveryN: 1,
	}
}

// packEvent builds a (topics, data) tuple for `eventName`.
//
// `indexedTopics` MUST be supplied in the same order as the indexed inputs in
// the ABI (excluding topic0 which is the event ID); `dataArgs` are the
// non-indexed values in declared order.
func packEvent(t *testing.T, evABI abi.ABI, eventName string, indexedTopics []common.Hash, dataArgs ...any) types.Log {
	t.Helper()
	ev, ok := evABI.Events[eventName]
	if !ok {
		t.Fatalf("packEvent: event %q not in ABI", eventName)
	}
	data, err := ev.Inputs.NonIndexed().Pack(dataArgs...)
	if err != nil {
		t.Fatalf("pack %s: %v", eventName, err)
	}
	topics := append([]common.Hash{ev.ID}, indexedTopics...)
	return types.Log{
		Topics:      topics,
		Data:        data,
		BlockNumber: 1234,
		TxHash:      common.HexToHash("0x" + strings.Repeat("a", 64)),
		Index:       1,
	}
}

// ───────────────── handler tests ─────────────────

func TestOnLoanOverdue(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	loanID := loanIDHash("01").Hex()
	seedLoanForReconciler(t, pool, loanID)

	now := time.Now().Unix()
	graceEnds := big.NewInt(now + 3600) // uint48 decodes as *big.Int
	lg := packEvent(t, contracts.LoanManagerABI, "LoanOverdue",
		[]common.Hash{loanIDHash("01")},
		uint64(now), graceEnds)
	lg.TxHash = common.HexToHash("0x" + strings.Repeat("b", 64))

	if err := r.onLoanOverdue(ctx, lg); err != nil {
		t.Fatalf("onLoanOverdue: %v", err)
	}

	got, _ := r.loans.Get(ctx, loanID)
	if got.State != "overdue" {
		t.Errorf("state = %q", got.State)
	}
	if got.GracePeriodEndsAt == nil || *got.GracePeriodEndsAt != graceEnds.Int64() {
		t.Errorf("graceEnds = %v", got.GracePeriodEndsAt)
	}

	// loan_events row appended.
	var n int
	_ = pool.QueryRow(ctx,
		`SELECT count(*) FROM loan_events WHERE loan_id=$1 AND event_type='LoanOverdue'`,
		strings.ToLower(loanID)).Scan(&n)
	if n != 1 {
		t.Errorf("expected 1 LoanOverdue event row; got %d", n)
	}
}

func TestOnLiquidationTriggered(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	loanID := loanIDHash("02").Hex()
	seedLoanForReconciler(t, pool, loanID)
	if err := r.loans.MarkOverdue(ctx, loanID, time.Now().Unix()-3600, time.Now().Unix()-60, 5); err != nil {
		t.Fatalf("seed overdue: %v", err)
	}

	lg := packEvent(t, contracts.LoanManagerABI, "LiquidationTriggered",
		[]common.Hash{loanIDHash("02")},
		big.NewInt(time.Now().Unix()))
	lg.TxHash = common.HexToHash("0x" + strings.Repeat("c", 64))

	if err := r.onLiquidationTriggered(ctx, lg); err != nil {
		t.Fatalf("onLiquidationTriggered: %v", err)
	}
	got, _ := r.loans.Get(ctx, loanID)
	if got.State != "liquidation_pending" {
		t.Errorf("state = %q", got.State)
	}
}

func TestOnLoanClosedByLiquidation_HappyAndBadDebt(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	// Happy path: recovery surplus.
	loanID := loanIDHash("03").Hex()
	seedLoanForReconciler(t, pool, loanID)
	lg := packEvent(t, contracts.LoanManagerABI, "LoanClosedByLiquidation",
		[]common.Hash{loanIDHash("03")},
		big.NewInt(110000000), // recoveredUsdc
		big.NewInt(500000),    // opsFee
		big.NewInt(4500000),   // surplusToBorrower
		big.NewInt(0),         // lenderHaircut
		false,                 // badDebt
	)
	lg.TxHash = common.HexToHash("0x" + strings.Repeat("d", 64))
	if err := r.onLoanClosedByLiquidation(ctx, lg); err != nil {
		t.Fatalf("onLoanClosedByLiquidation: %v", err)
	}
	got, _ := r.loans.Get(ctx, loanID)
	if got.State != "closed_liquidated" {
		t.Errorf("state = %q", got.State)
	}
	if got.RecoveredUsdcAtomic == nil || *got.RecoveredUsdcAtomic != "110000000" {
		t.Errorf("recovered = %v", got.RecoveredUsdcAtomic)
	}
	if got.SurplusReturnedAtomic == nil || *got.SurplusReturnedAtomic != "4500000" {
		t.Errorf("surplus = %v", got.SurplusReturnedAtomic)
	}

	// Bad debt path.
	loanID2 := loanIDHash("04").Hex()
	seedLoanForReconciler(t, pool, loanID2)
	lg2 := packEvent(t, contracts.LoanManagerABI, "LoanClosedByLiquidation",
		[]common.Hash{loanIDHash("04")},
		big.NewInt(70000000),
		big.NewInt(500000),
		big.NewInt(0),
		big.NewInt(34500000),
		true,
	)
	lg2.TxHash = common.HexToHash("0x" + strings.Repeat("e", 64))
	if err := r.onLoanClosedByLiquidation(ctx, lg2); err != nil {
		t.Fatalf("badDebt path: %v", err)
	}
	got2, _ := r.loans.Get(ctx, loanID2)
	if got2.State != "closed_bad_debt" {
		t.Errorf("state = %q", got2.State)
	}
	if !got2.BadDebt {
		t.Errorf("badDebt flag missing")
	}
}

func TestOnPlanOpened_StepExecuted_PlanFinalized(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	loanID := loanIDHash("05").Hex()
	seedLoanForReconciler(t, pool, loanID)

	// PlanOpened (indexed: loanId, borrower; data: 4 uint256)
	plan := packEvent(t, contracts.LiquidationExecutorABI, "PlanOpened",
		[]common.Hash{loanIDHash("05"), addressTopic(borrower)},
		big.NewInt(105000000),         // outstandingDebt
		big.NewInt(500000),            // opsFlatFee
		big.NewInt(500),               // opsResidualPctBps
		big.NewInt(time.Now().Unix()), // createdAt
	)
	plan.TxHash = common.HexToHash("0x" + strings.Repeat("1", 64))
	if err := r.onPlanOpened(ctx, plan); err != nil {
		t.Fatalf("onPlanOpened: %v", err)
	}
	var planState string
	_ = pool.QueryRow(ctx,
		`SELECT state FROM liquidation_plans WHERE loan_id=$1`, strings.ToLower(loanID)).
		Scan(&planState)
	if planState != "opened" {
		t.Errorf("plan state = %q", planState)
	}

	// StepExecuted — indexed: loanId, stepIdx; data: stepType, conditionId, amount, actualRecovery, state
	conditionID := common.HexToHash("0xC1")
	step := packEvent(t, contracts.LiquidationExecutorABI, "StepExecuted",
		[]common.Hash{loanIDHash("05"), uintTopic(0)},
		uint8(0),              // stepType = merge
		[32]byte(conditionID), // conditionId
		big.NewInt(50000000),  // amount
		big.NewInt(50000000),  // actualRecovery
		uint8(2),              // state = succeeded
	)
	step.TxHash = common.HexToHash("0x" + strings.Repeat("2", 64))
	step.Index = 0
	if err := r.onStepExecuted(ctx, step); err != nil {
		t.Fatalf("onStepExecuted: %v", err)
	}

	// PlanFinalized — fully-recovered, no bad debt.
	fin := packEvent(t, contracts.LiquidationExecutorABI, "PlanFinalized",
		[]common.Hash{loanIDHash("05")},
		big.NewInt(108000000),
		big.NewInt(500000),
		big.NewInt(2500000),
		big.NewInt(0),
		false,
	)
	fin.TxHash = common.HexToHash("0x" + strings.Repeat("3", 64))
	if err := r.onPlanFinalized(ctx, fin); err != nil {
		t.Fatalf("onPlanFinalized: %v", err)
	}
	var finalState, opsFee string
	_ = pool.QueryRow(ctx,
		`SELECT state, ops_fee_charged_atomic::text FROM liquidation_plans WHERE loan_id=$1`,
		strings.ToLower(loanID)).Scan(&finalState, &opsFee)
	if finalState != "finalised" || opsFee != "500000" {
		t.Errorf("final state=%q opsFee=%q", finalState, opsFee)
	}
}

func TestHandleLoanManagerEvent_DispatchAndUnknownTopic(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	loanID := loanIDHash("06").Hex()
	seedLoanForReconciler(t, pool, loanID)

	// Dispatch a LoanRepaid event.
	repay := packEvent(t, contracts.LoanManagerABI, "LoanRepaid",
		[]common.Hash{loanIDHash("06")},
		big.NewInt(105000000), big.NewInt(5000000),
	)
	repay.TxHash = common.HexToHash("0x" + strings.Repeat("7", 64))
	if err := r.handleLoanManagerEvent(ctx, repay); err != nil {
		t.Fatalf("dispatch LoanRepaid: %v", err)
	}
	got, _ := r.loans.Get(ctx, loanID)
	if got.State != "closed_repaid" {
		t.Errorf("state = %q", got.State)
	}

	// Unknown topic: handleLoanManagerEvent returns nil (silently ignored).
	unknown := types.Log{
		Topics: []common.Hash{common.HexToHash("0xdead")},
		Data:   nil,
	}
	if err := r.handleLoanManagerEvent(ctx, unknown); err != nil {
		t.Errorf("expected nil on unknown topic; got %v", err)
	}

	// LegacyLiquidationPlanned (best-effort path).
	planned := types.Log{
		Topics:      []common.Hash{contracts.LoanManagerABI.Events["LiquidationPlanned"].ID, loanIDHash("06")},
		Data:        nil,
		BlockNumber: 999,
		TxHash:      common.HexToHash("0x" + strings.Repeat("8", 64)),
	}
	if err := r.handleLoanManagerEvent(ctx, planned); err != nil {
		t.Errorf("LiquidationPlanned: %v", err)
	}
}

func TestHandleLendingPoolEvent_AllBranches(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	lender := common.HexToAddress("0xCAFEBABE00000000000000000000000000000001")

	// Deposited.
	dep := packEvent(t, contracts.LendingPoolABI, "Deposited",
		[]common.Hash{addressTopic(lender.Hex())},
		big.NewInt(1_000_000_000),
		big.NewInt(1_000_000_000),
		big.NewInt(1_000_000_000_000_000_000),
	)
	dep.TxHash = common.HexToHash("0x" + strings.Repeat("a", 64))
	if err := r.handleLendingPoolEvent(ctx, dep); err != nil {
		t.Fatalf("Deposited: %v", err)
	}

	// YieldAccrued.
	y := packEvent(t, contracts.LendingPoolABI, "YieldAccrued",
		nil,
		big.NewInt(1_000_000), big.NewInt(600_000), big.NewInt(300_000), big.NewInt(100_000),
	)
	y.TxHash = common.HexToHash("0x" + strings.Repeat("b", 64))
	if err := r.handleLendingPoolEvent(ctx, y); err != nil {
		t.Fatalf("YieldAccrued: %v", err)
	}

	// BadDebtAbsorbed.
	bd := packEvent(t, contracts.LendingPoolABI, "BadDebtAbsorbed",
		nil,
		big.NewInt(1_000_000), big.NewInt(700_000), big.NewInt(300_000),
	)
	bd.TxHash = common.HexToHash("0x" + strings.Repeat("c", 64))
	if err := r.handleLendingPoolEvent(ctx, bd); err != nil {
		t.Fatalf("BadDebtAbsorbed: %v", err)
	}
	var ledgerCount int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM bad_debt_ledger`).Scan(&ledgerCount)
	if ledgerCount != 1 {
		t.Errorf("expected ledger row; got %d", ledgerCount)
	}

	// Withdrawn.
	w := packEvent(t, contracts.LendingPoolABI, "Withdrawn",
		[]common.Hash{addressTopic(lender.Hex())},
		big.NewInt(500_000_000),
		big.NewInt(500_000_000),
		big.NewInt(1_000_000_000_000_000_000),
	)
	w.TxHash = common.HexToHash("0x" + strings.Repeat("d", 64))
	if err := r.handleLendingPoolEvent(ctx, w); err != nil {
		t.Fatalf("Withdrawn: %v", err)
	}

	// Unknown topic — silent no-op.
	if err := r.handleLendingPoolEvent(ctx, types.Log{Topics: []common.Hash{common.HexToHash("0xdead")}}); err != nil {
		t.Errorf("unknown topic: %v", err)
	}

	// All four AppendEvent rows are visible in loan_events.
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM loan_events WHERE event_type IN ('Deposited','Withdrawn','YieldAccrued','BadDebtAbsorbed')`).Scan(&n)
	if n != 4 {
		t.Errorf("expected 4 loan_events rows; got %d", n)
	}
}

func TestHandleExecutorEvent_DispatchAndUnknown(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	loanID := loanIDHash("09").Hex()
	seedLoanForReconciler(t, pool, loanID)

	plan := packEvent(t, contracts.LiquidationExecutorABI, "PlanOpened",
		[]common.Hash{loanIDHash("09"), addressTopic(borrower)},
		big.NewInt(105000000), big.NewInt(500000), big.NewInt(500), big.NewInt(0))
	if err := r.handleExecutorEvent(ctx, plan); err != nil {
		t.Fatalf("dispatch plan: %v", err)
	}
	if err := r.handleExecutorEvent(ctx, types.Log{Topics: []common.Hash{common.HexToHash("0xff")}}); err != nil {
		t.Errorf("unknown executor topic: %v", err)
	}
}

func TestDispatch_RoutesByContractName(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	// Empty topics → nil (early-return).
	if err := r.dispatch(ctx, "LoanManager", types.Log{}); err != nil {
		t.Errorf("empty topics: %v", err)
	}
	// Unknown contract → nil.
	if err := r.dispatch(ctx, "Mystery", types.Log{Topics: []common.Hash{common.HexToHash("0x1")}}); err != nil {
		t.Errorf("unknown contract: %v", err)
	}
}

// Reference common.Address tag to silence unused-import warning if reshuffled.
var _ = common.Address{}

func TestOnLiquidationPlanned_LegacyEvent(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()
	loanID := loanIDHash("0a").Hex()
	seedLoanForReconciler(t, pool, loanID)

	lg := types.Log{
		Topics: []common.Hash{
			contracts.LoanManagerABI.Events["LiquidationPlanned"].ID,
			loanIDHash("0a"),
		},
		Data:        nil,
		BlockNumber: 11,
		TxHash:      common.HexToHash("0x" + strings.Repeat("9", 64)),
		Index:       0,
	}
	if err := r.onLiquidationPlanned(ctx, lg); err != nil {
		t.Fatalf("onLiquidationPlanned: %v", err)
	}
	got, _ := r.loans.Get(ctx, loanID)
	if got.State != "liquidation_pending" {
		t.Errorf("state = %q", got.State)
	}
}

func TestBootstrapStartBlock(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	ctx := context.Background()

	// Default: no env, no submissions, head < lookback → 0.
	r.lookbackBlocks = 1000
	if got := r.bootstrapStartBlock(ctx, 500); got != 0 {
		t.Errorf("head<lookback expected 0; got %d", got)
	}

	// head > lookback returns head - lookback.
	if got := r.bootstrapStartBlock(ctx, 5_000); got != 4_000 {
		t.Errorf("head-lookback = %d want 4000", got)
	}

	// bootstrap-from-env wins, unless higher than head.
	r.bootstrapFromEnv = 200
	if got := r.bootstrapStartBlock(ctx, 5_000); got != 200 {
		t.Errorf("env override = %d", got)
	}
	r.bootstrapFromEnv = 99_999
	if got := r.bootstrapStartBlock(ctx, 5_000); got != 0 {
		t.Errorf("env > head expected 0; got %d", got)
	}

	// open_submission >0 path: insert a row with positive block_number and ensure
	// MinOpenSubmissionBlock is used.
	r.bootstrapFromEnv = 0
	if _, err := pool.Exec(ctx, `
        INSERT INTO loan_events (loan_id, event_type, block_number, tx_hash, log_index, payload_json)
        VALUES (NULL, 'open_submission', 1500, '0xseed', -1, '{}'::jsonb)`); err != nil {
		t.Fatalf("seed events: %v", err)
	}
	if got := r.bootstrapStartBlock(ctx, 10_000); got != 1000 {
		t.Errorf("min-500 path = %d want 1000", got)
	}

	// Edge: min ≤500.
	if _, err := pool.Exec(ctx, `
        INSERT INTO loan_events (loan_id, event_type, block_number, tx_hash, log_index, payload_json)
        VALUES (NULL, 'open_submission', 100, '0xseed2', -1, '{}'::jsonb)`); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if got := r.bootstrapStartBlock(ctx, 10_000); got != 0 {
		t.Errorf("min<=500 expected 0; got %d", got)
	}
}

func TestPtrStrAndHelpers(t *testing.T) {
	t.Parallel()
	p := ptrStr("hi")
	if p == nil || *p != "hi" {
		t.Errorf("ptrStr broken")
	}
}

func TestRehydrate_EmptyIsNoop(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	if err := r.rehydrateLoansMissingCollateral(context.Background()); err != nil {
		t.Errorf("expected nil with empty DB; got %v", err)
	}
}

// ─── ABI-decode error paths (the only branches not covered by happy-path
//     tests on the new handlers).

func TestOnLoanOverdue_ABIDecodeError(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	// Topics[0] = correct event id; Data is corrupt (1 byte instead of full layout).
	lg := types.Log{
		Topics: []common.Hash{
			contracts.LoanManagerABI.Events["LoanOverdue"].ID,
			loanIDHash("99"),
		},
		Data: []byte{0x01},
	}
	if err := r.onLoanOverdue(context.Background(), lg); err == nil {
		t.Errorf("expected decode error")
	}
}

func TestOnLiquidationTriggered_ABIDecodeError(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	lg := types.Log{
		Topics: []common.Hash{
			contracts.LoanManagerABI.Events["LiquidationTriggered"].ID,
			loanIDHash("98"),
		},
		Data: []byte{0x02},
	}
	if err := r.onLiquidationTriggered(context.Background(), lg); err == nil {
		t.Errorf("expected decode error")
	}
}

func TestOnLoanClosedByLiquidation_ABIDecodeError(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	lg := types.Log{
		Topics: []common.Hash{
			contracts.LoanManagerABI.Events["LoanClosedByLiquidation"].ID,
			loanIDHash("97"),
		},
		Data: []byte{0x03},
	}
	if err := r.onLoanClosedByLiquidation(context.Background(), lg); err == nil {
		t.Errorf("expected decode error")
	}
}

func TestOnPlanOpened_ABIDecodeError(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	lg := types.Log{
		Topics: []common.Hash{
			contracts.LiquidationExecutorABI.Events["PlanOpened"].ID,
			loanIDHash("96"),
			addressTopic(borrower),
		},
		Data: []byte{0x04},
	}
	if err := r.onPlanOpened(context.Background(), lg); err == nil {
		t.Errorf("expected decode error")
	}
}

func TestOnStepExecuted_ABIDecodeError(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	lg := types.Log{
		Topics: []common.Hash{
			contracts.LiquidationExecutorABI.Events["StepExecuted"].ID,
			loanIDHash("95"), uintTopic(0),
		},
		Data: []byte{0x05},
	}
	if err := r.onStepExecuted(context.Background(), lg); err == nil {
		t.Errorf("expected decode error")
	}
}

func TestOnPlanFinalized_ABIDecodeError(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	lg := types.Log{
		Topics: []common.Hash{
			contracts.LiquidationExecutorABI.Events["PlanFinalized"].ID,
			loanIDHash("94"),
		},
		Data: []byte{0x06},
	}
	if err := r.onPlanFinalized(context.Background(), lg); err == nil {
		t.Errorf("expected decode error")
	}
}

func TestHandleLendingPoolEvent_ABIDecodeErrors(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	for _, name := range []string{"Deposited", "Withdrawn", "YieldAccrued", "BadDebtAbsorbed"} {
		ev := contracts.LendingPoolABI.Events[name]
		topics := []common.Hash{ev.ID}
		if name == "Deposited" || name == "Withdrawn" {
			topics = append(topics, addressTopic("0xAAA"))
		}
		lg := types.Log{Topics: topics, Data: []byte{0xff}}
		if err := r.handleLendingPoolEvent(context.Background(), lg); err == nil {
			t.Errorf("%s: expected decode error", name)
		}
	}
}

// ─── tick / processLogs via stubbed RPC ───

type stubRPC struct {
	mu       sync.Mutex
	handlers map[string]func() any
	calls    []string
}

func newStub() *stubRPC { return &stubRPC{handlers: map[string]func() any{}} }

func (s *stubRPC) on(method string, fn func() any) *stubRPC {
	s.handlers[method] = fn
	return s
}

func (s *stubRPC) serve(t *testing.T) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req struct {
			JSONRPC string          `json:"jsonrpc"`
			ID      json.RawMessage `json:"id"`
			Method  string          `json:"method"`
		}
		if err := json.Unmarshal(body, &req); err != nil {
			http.Error(w, "bad", 400)
			return
		}
		s.mu.Lock()
		s.calls = append(s.calls, req.Method)
		fn, ok := s.handlers[req.Method]
		s.mu.Unlock()
		var res any = "0x"
		if ok {
			res = fn()
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"jsonrpc": "2.0", "id": req.ID, "result": res,
		})
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestProcessLogs_BootstrapsAndAdvancesCursor(t *testing.T) {
	pool := testdb.Open(t)
	stub := newStub().
		on("eth_chainId", func() any { return "0x13882" }).
		on("eth_blockNumber", func() any { return "0x64" }). // 100
		on("eth_getLogs", func() any { return []any{} }).
		on("net_version", func() any { return "80002" })
	srv := stub.serve(t)

	client, err := contracts.Dial(context.Background(), srv.URL, 80002, contracts.Addresses{
		LoanManager: "0x000000000000000000000000000000000000dEaD",
	})
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	t.Cleanup(client.Close)

	r := newReconciler(t, pool)
	r.chain = client
	r.confirmations = 5

	// processLogs walks blocks 1..(100-5)=95 in chunks of (env-overridden) maxBlocksPerPoll.
	if err := r.processLogs(context.Background(), "LoanManager", client.LoanManager, 95); err != nil {
		t.Fatalf("processLogs: %v", err)
	}
	got, err := r.loans.LastEventBlock(context.Background(), "LoanManager", 0)
	if err != nil {
		t.Fatalf("LastEventBlock: %v", err)
	}
	if got == 0 {
		t.Errorf("expected cursor to advance past 0; got %d", got)
	}
}

func TestProcessLogs_ZeroAddrIsNoop(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	if err := r.processLogs(context.Background(), "X", common.Address{}, 100); err != nil {
		t.Errorf("zero addr should noop; got %v", err)
	}
}

// uint256Zero is the ABI-encoded hex for uint256(0); used by the stub server
// to satisfy ethclient eth_call decodes uniformly.
const uint256Zero = "0x0000000000000000000000000000000000000000000000000000000000000000"

func TestBackfillPendingOpenSubmissions_ContinuesOnReceiptError(t *testing.T) {
	pool := testdb.Open(t)
	stub := newStub().
		on("eth_chainId", func() any { return "0x13882" }).
		// Return null for getTransactionReceipt so the call fails — exercises the
		// "warn + continue" branch in backfill.
		on("eth_getTransactionReceipt", func() any { return nil }).
		on("net_version", func() any { return "80002" })
	srv := stub.serve(t)
	client, err := contracts.Dial(context.Background(), srv.URL, 80002, contracts.Addresses{
		LoanManager: "0x000000000000000000000000000000000000d001",
	})
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	t.Cleanup(client.Close)

	r := newReconciler(t, pool)
	r.chain = client

	// Seed one unindexed open_submission with a tx hash that the stub won't resolve.
	ctx := context.Background()
	if err := r.loans.RecordOpenSubmission(ctx,
		"q1",
		"0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
	); err != nil {
		t.Fatalf("RecordOpenSubmission: %v", err)
	}
	if err := r.backfillPendingOpenSubmissions(ctx); err != nil {
		t.Fatalf("backfill: %v", err)
	}
}

func TestRehydrateLoansMissingCollateral_EmptyIsNoop(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	if err := r.rehydrateLoansMissingCollateral(context.Background()); err != nil {
		t.Fatalf("rehydrate: %v", err)
	}
}

func TestRun_CleanShutdownOnContextCancel(t *testing.T) {
	pool := testdb.Open(t)
	stub := newStub().
		on("eth_chainId", func() any { return "0x13882" }).
		on("eth_blockNumber", func() any { return "0x64" }).
		on("eth_getLogs", func() any { return []any{} }).
		on("eth_call", func() any { return uint256Zero }).
		on("net_version", func() any { return "80002" })
	srv := stub.serve(t)

	client, err := contracts.Dial(context.Background(), srv.URL, 80002, contracts.Addresses{
		LoanManager: "0x000000000000000000000000000000000000d001",
		LendingPool: "0x000000000000000000000000000000000000d002",
	})
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	t.Cleanup(client.Close)

	r := newReconciler(t, pool)
	r.chain = client
	r.pool = lendingpool.NewService(pool, client)

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	if err := r.Run(ctx); err != nil {
		t.Fatalf("Run: %v", err)
	}
}

// New() constructor with explicit confirmations + env-var hooks.
func TestNew_ConstructorWiresFields(t *testing.T) {
	rec := New(&contracts.Client{}, nil, nil, nil, nil, zap.NewNop(), 0)
	if rec.confirmations == 0 {
		t.Errorf("expected default confirmations > 0")
	}
	rec2 := New(&contracts.Client{}, nil, nil, nil, nil, zap.NewNop(), 12)
	if rec2.confirmations != 12 {
		t.Errorf("explicit confirmations = %d", rec2.confirmations)
	}
	// Env-driven overrides.
	t.Setenv("RECONCILER_MAX_BLOCKS_PER_POLL", "55")
	t.Setenv("RECONCILER_START_BLOCK", "777")
	t.Setenv("RECONCILER_LOOKBACK_BLOCKS", "5000")
	rec3 := New(&contracts.Client{}, nil, nil, nil, nil, zap.NewNop(), 1)
	if rec3.bootstrapFromEnv != 777 {
		t.Errorf("env start block = %d", rec3.bootstrapFromEnv)
	}
	if rec3.lookbackBlocks != 5000 {
		t.Errorf("env lookback = %d", rec3.lookbackBlocks)
	}
	if maxBlocksPerPoll != 55 {
		t.Errorf("env max blocks = %d", maxBlocksPerPoll)
	}
}
