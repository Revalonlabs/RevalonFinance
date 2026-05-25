package keeperjobs

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/testdb"
)

// ───────────────── unit ─────────────────

func TestHexToBytes32(t *testing.T) {
	t.Parallel()
	full := strings.Repeat("ab", 32)
	cases := []struct {
		in      string
		wantErr bool
	}{
		{"0x" + full, false},
		{full, false},
		{"  0x" + full + "  ", false},
		{"0xshort", true},
		{strings.Repeat("z", 64), false}, // common.FromHex tolerates non-hex by truncation
	}
	for _, c := range cases {
		out, err := hexToBytes32(c.in)
		if (err != nil) != c.wantErr {
			t.Errorf("hexToBytes32(%q) err=%v wantErr=%v", c.in, err, c.wantErr)
		}
		if err == nil && len(out) != 32 {
			t.Errorf("len=%d want 32", len(out))
		}
	}
}

// ───────────────── helpers ─────────────────

type fakeSender struct {
	mu       sync.Mutex
	calls    []fakeCall
	nextHash common.Hash
	err      error
}

type fakeCall struct {
	to     common.Address
	method string
	args   []any
}

func (f *fakeSender) SendCall(_ context.Context, to common.Address, _ abi.ABI, method string, args ...any) (common.Hash, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return common.Hash{}, f.err
	}
	f.calls = append(f.calls, fakeCall{to: to, method: method, args: append([]any(nil), args...)})
	if (f.nextHash == common.Hash{}) {
		// Generate a unique deterministic hash per call.
		var h common.Hash
		h[31] = byte(len(f.calls))
		return h, nil
	}
	return f.nextHash, nil
}

func makeChecker(t *testing.T, pool *db.Pool, sender TxSender) *MaturityChecker {
	t.Helper()
	store := loans.NewStore(pool)
	chain := &contracts.Client{LoanManager: common.HexToAddress("0xdeadbeef00000000000000000000000000000000")}
	return NewMaturityChecker(pool, chain, store, sender, zap.NewNop())
}

const borrower = "0x3333333333333333333333333333333333333333"

func loanID(suffix string) string {
	full := "0x" + strings.Repeat("0", 64)
	full = full[:len(full)-len(suffix)] + suffix
	return strings.ToLower(full)
}

func seedActiveLoan(t *testing.T, pool *db.Pool, suffix string, maturityTs int64) string {
	t.Helper()
	id := loanID(suffix)
	rec := &loans.LoanRecord{
		LoanID: id, BorrowerAddress: borrower, State: "active",
		PrincipalAtomic: "1000", FeeAtomic: "50", DebtAtMaturityAtomic: "1050",
		OutstandingDebtAtomic: "1050", SettlementAsset: "0xusdc",
		OpenedAt: time.Now().Unix() - 7200, MaturityTs: maturityTs,
		CollateralHash: "0x", PolicyVersion: 1, HealthFactor: "1.0",
	}
	if err := loans.NewStore(pool).UpsertLoan(context.Background(), rec, 1, ""); err != nil {
		t.Fatalf("upsert: %v", err)
	}
	return id
}

// ───────────────── Tick ─────────────────

func TestMaturityChecker_Tick_NoWork(t *testing.T) {
	pool := testdb.Open(t)
	sender := &fakeSender{}
	m := makeChecker(t, pool, sender)
	stats, err := m.Tick(context.Background())
	if err != nil {
		t.Fatalf("Tick: %v", err)
	}
	if stats != (TickStats{}) {
		t.Errorf("expected zero stats; got %+v", stats)
	}
	if len(sender.calls) != 0 {
		t.Errorf("unexpected calls: %v", sender.calls)
	}
}

func TestMaturityChecker_Tick_MarkOverdue(t *testing.T) {
	pool := testdb.Open(t)
	sender := &fakeSender{}
	m := makeChecker(t, pool, sender)
	now := time.Now().Unix()
	m.now = func() int64 { return now }

	id := seedActiveLoan(t, pool, "a1", now-1000)

	stats, err := m.Tick(context.Background())
	if err != nil {
		t.Fatalf("Tick: %v", err)
	}
	if stats.MarkedOverdue != 1 {
		t.Errorf("MarkedOverdue = %d", stats.MarkedOverdue)
	}
	if len(sender.calls) != 1 || sender.calls[0].method != "markOverdue" {
		t.Errorf("sender calls = %+v", sender.calls)
	}
	_ = id

	// keeper_jobs should have a succeeded row.
	var state, txHash string
	if err := pool.QueryRow(context.Background(), `
        SELECT state, tx_hash FROM keeper_jobs
         WHERE job_type='maturity_check'
         ORDER BY job_id DESC LIMIT 1`).Scan(&state, &txHash); err != nil {
		t.Fatalf("scan keeper_job: %v", err)
	}
	if state != "succeeded" {
		t.Errorf("state = %q", state)
	}
	if txHash == "" {
		t.Errorf("expected tx_hash to be set")
	}

	// Calling Tick again immediately should NOT re-send (cooldown).
	stats2, _ := m.Tick(context.Background())
	if stats2.MarkedOverdue != 0 {
		t.Errorf("cooldown not honoured; MarkedOverdue=%d", stats2.MarkedOverdue)
	}
}

func TestMaturityChecker_Tick_TriggerLiquidation(t *testing.T) {
	pool := testdb.Open(t)
	sender := &fakeSender{}
	m := makeChecker(t, pool, sender)
	now := time.Now().Unix()
	m.now = func() int64 { return now }

	// Seed an overdue loan with expired grace.
	id := seedActiveLoan(t, pool, "a2", now-3600)
	if err := loans.NewStore(pool).MarkOverdue(context.Background(), id, now-3600, now-60, 100); err != nil {
		t.Fatalf("MarkOverdue: %v", err)
	}

	stats, err := m.Tick(context.Background())
	if err != nil {
		t.Fatalf("Tick: %v", err)
	}
	if stats.TriggeredLiquidation != 1 {
		t.Errorf("TriggeredLiquidation = %d", stats.TriggeredLiquidation)
	}
	if len(sender.calls) != 1 || sender.calls[0].method != "triggerLiquidation" {
		t.Errorf("sender calls = %+v", sender.calls)
	}
}

func TestMaturityChecker_Tick_PropagatesSendErrors(t *testing.T) {
	pool := testdb.Open(t)
	sender := &fakeSender{err: errors.New("nonce too low")}
	m := makeChecker(t, pool, sender)
	now := time.Now().Unix()
	m.now = func() int64 { return now }
	seedActiveLoan(t, pool, "a3", now-100)

	stats, err := m.Tick(context.Background())
	if err != nil {
		t.Fatalf("Tick: %v", err)
	}
	if stats.Errors != 1 {
		t.Errorf("expected 1 error; got %d", stats.Errors)
	}
	if stats.MarkedOverdue != 0 {
		t.Errorf("expected 0 successes; got %d", stats.MarkedOverdue)
	}

	// keeper_jobs should have a failed row.
	var state, lastErr string
	if err := pool.QueryRow(context.Background(), `
        SELECT state, last_error FROM keeper_jobs
         WHERE job_type='maturity_check' ORDER BY job_id DESC LIMIT 1`).
		Scan(&state, &lastErr); err != nil {
		t.Fatalf("scan: %v", err)
	}
	if state != "failed" {
		t.Errorf("state = %q", state)
	}
	if !strings.Contains(lastErr, "nonce") {
		t.Errorf("error not recorded: %q", lastErr)
	}
}

func TestMaturityChecker_Tick_NilWalletReturnsError(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, nil)
	now := time.Now().Unix()
	m.now = func() int64 { return now }
	seedActiveLoan(t, pool, "a4", now-100)

	stats, err := m.Tick(context.Background())
	if err != nil {
		t.Fatalf("Tick: %v", err)
	}
	if stats.MarkedOverdue != 0 || stats.Errors == 0 {
		t.Errorf("expected error count >0 with nil wallet; got %+v", stats)
	}
}

func TestMaturityChecker_Tick_MissingDeps(t *testing.T) {
	m := &MaturityChecker{}
	if _, err := m.Tick(context.Background()); err == nil {
		t.Errorf("expected error when chain/loans nil")
	}
}

// ───────────────── shouldAct ─────────────────

func TestShouldAct_FailOpenOnDBError(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, &fakeSender{})
	pool.Close()
	if !m.shouldAct(context.Background(), "maturity_check", "0xLoan") {
		t.Errorf("expected fail-open on db error")
	}
}

func TestShouldAct_RespectsCooldown(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, &fakeSender{})

	// Record a recent success — store lowercases target_id, mirror that.
	if _, err := pool.Exec(context.Background(), `
        INSERT INTO keeper_jobs (job_type, target_id, payload_json, state, attempts, next_run_at, last_run_at)
        VALUES ('maturity_check', '0xloan', '{}'::jsonb, 'succeeded', 1, now(), now())`); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if m.shouldAct(context.Background(), "maturity_check", "0xLoan") {
		t.Errorf("expected suppressed within cooldown window")
	}

	// Bump retryAfter to negative — anything counts as expired.
	m.retryAfter = -1 * time.Second
	if !m.shouldAct(context.Background(), "maturity_check", "0xLoan") {
		t.Errorf("expected actable after cooldown elapsed")
	}
}

// ───────────────── direct send helpers ─────────────────

func TestMarkOverdue_RejectsBadID(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, &fakeSender{})
	if _, err := m.markOverdue(context.Background(), "not-hex"); err == nil {
		t.Errorf("expected error for bad loan id")
	}
}

func TestTriggerLiquidation_RejectsBadID(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, &fakeSender{})
	if _, err := m.triggerLiquidation(context.Background(), "not-hex"); err == nil {
		t.Errorf("expected error for bad loan id")
	}
}

func TestMarkOverdue_NilWallet(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, nil)
	if _, err := m.markOverdue(context.Background(), strings.Repeat("ab", 32)); err == nil {
		t.Errorf("expected error with nil wallet")
	}
}

func TestTriggerLiquidation_NilWallet(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, nil)
	if _, err := m.triggerLiquidation(context.Background(), strings.Repeat("ab", 32)); err == nil {
		t.Errorf("expected error with nil wallet")
	}
}

// ───────────────── recordJob helpers ─────────────────

func TestRecordJobFunctions_HandleClosedPoolGracefully(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, &fakeSender{})
	pool.Close()
	// Should NOT panic; warnings logged.
	m.recordJobSuccess(context.Background(), "maturity_check", "0xL", "0xTx")
	m.recordJobFailure(context.Background(), "maturity_check", "0xL", errors.New("boom"))
}

// Tick returns from ListMaturedActive when the underlying DB pool is closed —
// exercises the error-wrap branch around `listMaturedActive`.
func TestMaturityChecker_Tick_ListMaturedActiveError(t *testing.T) {
	pool := testdb.Open(t)
	m := makeChecker(t, pool, &fakeSender{})
	pool.Close()
	if _, err := m.Tick(context.Background()); err == nil {
		t.Errorf("expected error on closed pool")
	}
}
