package loans

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/testdb"
)

// ───────────────── unit helpers (no DB) ─────────────────

func TestZeroIfEmpty(t *testing.T) {
	t.Parallel()
	cases := []struct {
		in, want string
	}{
		{"", "0"},
		{"0", "0"},
		{"123", "123"},
		{" ", " "}, // intentional — we don't trim
	}
	for _, c := range cases {
		if got := zeroIfEmpty(c.in); got != c.want {
			t.Errorf("zeroIfEmpty(%q) = %q want %q", c.in, got, c.want)
		}
	}
}

func TestNullIfEmpty(t *testing.T) {
	t.Parallel()
	if got := nullIfEmpty(""); got != nil {
		t.Errorf("nullIfEmpty empty = %v want nil", got)
	}
	if got := nullIfEmpty("x"); got != "x" {
		t.Errorf("nullIfEmpty x = %v", got)
	}
	if got := nullIfEmptyPtr(nil); got != nil {
		t.Errorf("nullIfEmptyPtr nil = %v want nil", got)
	}
	empty := ""
	if got := nullIfEmptyPtr(&empty); got != nil {
		t.Errorf("nullIfEmptyPtr &empty = %v want nil", got)
	}
	v := "hello"
	if got := nullIfEmptyPtr(&v); got != "hello" {
		t.Errorf("nullIfEmptyPtr &v = %v", got)
	}
}

// ───────────────── RepayPreview (pure) ─────────────────

func TestBuildRepayPreview_states(t *testing.T) {
	t.Parallel()
	store := &Store{}
	ctx := context.Background()

	base := &LoanRecord{
		LoanID:                "0xabc",
		BorrowerAddress:       "0xAbCDef0000000000000000000000000000000001",
		State:                 "active",
		OutstandingDebtAtomic: "100000000", // 100 USDC
		SettlementAsset:       "0xusdc",
		MaturityTs:            time.Now().Unix() + 3600,
		GracePeriodSeconds:    172800,
	}
	rc := RepayContext{
		BalanceAtomic:      "200000000", // 200 USDC
		AllowanceAtomic:    "0",
		VaultAddress:       "0xVault",
		LoanManagerAddress: "0xLM",
	}

	t.Run("active loan with enough balance, needs approval", func(t *testing.T) {
		out, err := store.BuildRepayPreview(ctx, base, rc)
		if err != nil {
			t.Fatalf("err: %v", err)
		}
		if !out.Repayable {
			t.Errorf("expected repayable")
		}
		if !out.NeedsApproval {
			t.Errorf("expected needs approval (allowance < owed)")
		}
		if !out.HasSufficientBalance {
			t.Errorf("expected sufficient balance")
		}
		if out.TotalRepayAtomic != "100000000" {
			t.Errorf("totalRepay = %q", out.TotalRepayAtomic)
		}
		if out.VaultAddress != "0xvault" {
			t.Errorf("vault lowercased? got %q", out.VaultAddress)
		}
		if out.BorrowerAddress != "0xabcdef0000000000000000000000000000000001" {
			t.Errorf("borrowerAddress should be lowercased; got %q", out.BorrowerAddress)
		}
		if out.BlockedReason != "" {
			t.Errorf("unexpected blocked: %q", out.BlockedReason)
		}
		// Pre-overdue grace prediction surfaces a future end ts.
		if out.GracePeriodEndsAt == nil || *out.GracePeriodEndsAt < out.MaturityTs {
			t.Errorf("missing predicted grace end")
		}
	})

	t.Run("insufficient balance still repayable", func(t *testing.T) {
		rcLow := rc
		rcLow.BalanceAtomic = "5"
		out, err := store.BuildRepayPreview(ctx, base, rcLow)
		if err != nil {
			t.Fatalf("err: %v", err)
		}
		if out.HasSufficientBalance {
			t.Errorf("expected insufficient balance")
		}
		if !out.Repayable {
			t.Errorf("repayability is state-driven, not balance-driven")
		}
	})

	t.Run("allowance satisfies — no approval", func(t *testing.T) {
		rcAll := rc
		rcAll.AllowanceAtomic = "100000000"
		out, _ := store.BuildRepayPreview(ctx, base, rcAll)
		if out.NeedsApproval {
			t.Errorf("expected no approval when allowance == owed")
		}
	})

	t.Run("overdue, inside grace window", func(t *testing.T) {
		l := *base
		l.State = "overdue"
		grace := time.Now().Unix() + 3600
		l.GracePeriodEndsAt = &grace
		out, _ := store.BuildRepayPreview(ctx, &l, rc)
		if !out.Repayable {
			t.Errorf("overdue → repayable")
		}
		if !out.InGracePeriod {
			t.Errorf("expected inGracePeriod=true (1h remaining)")
		}
		if out.SecondsToGraceEnd == nil || *out.SecondsToGraceEnd <= 0 {
			t.Errorf("expected positive secondsToGraceEnd")
		}
	})

	t.Run("overdue, past grace window", func(t *testing.T) {
		l := *base
		l.State = "overdue"
		past := time.Now().Unix() - 60
		l.GracePeriodEndsAt = &past
		out, _ := store.BuildRepayPreview(ctx, &l, rc)
		if !out.Repayable {
			t.Errorf("contract still allows repay in overdue state")
		}
		if out.InGracePeriod {
			t.Errorf("expected inGracePeriod=false past expiry")
		}
		if out.SecondsToGraceEnd == nil || *out.SecondsToGraceEnd > 0 {
			t.Errorf("expected non-positive secondsToGraceEnd")
		}
	})

	t.Run("blocked states", func(t *testing.T) {
		for state, reason := range map[string]string{
			"pending":             "loan still confirming on chain",
			"liquidation_pending": "grace period expired",
			"liquidation_planned": "grace period expired",
			"closed_repaid":       "already repaid",
			"closed_liquidated":   "already liquidated",
			"closed_bad_debt":     "already liquidated",
			"weird_unknown":       "not repayable in state weird_unknown",
		} {
			l := *base
			l.State = state
			out, _ := store.BuildRepayPreview(ctx, &l, rc)
			if out.Repayable {
				t.Errorf("state %q → must not be repayable", state)
			}
			if !strings.Contains(out.BlockedReason, reason) {
				t.Errorf("state %q reason=%q want containing %q", state, out.BlockedReason, reason)
			}
		}
	})

	t.Run("bad input rejected", func(t *testing.T) {
		bad := *base
		bad.OutstandingDebtAtomic = "not-a-number"
		if _, err := store.BuildRepayPreview(ctx, &bad, rc); err == nil {
			t.Errorf("expected error for bad outstanding")
		}
		rcBadBal := rc
		rcBadBal.BalanceAtomic = "xxx"
		if _, err := store.BuildRepayPreview(ctx, base, rcBadBal); err == nil {
			t.Errorf("expected error for bad balance")
		}
		rcBadAll := rc
		rcBadAll.AllowanceAtomic = "yyy"
		if _, err := store.BuildRepayPreview(ctx, base, rcBadAll); err == nil {
			t.Errorf("expected error for bad allowance")
		}
	})
}

// ───────────────── DB integration ─────────────────

const (
	borrower   = "0x1111111111111111111111111111111111111111"
	borrowerLC = "0x1111111111111111111111111111111111111111"
)

func loanID(id string) string {
	if !strings.HasPrefix(id, "0x") {
		id = "0x" + id
	}
	// pad to 32 bytes hex
	for len(id) < 66 {
		id += "0"
	}
	return strings.ToLower(id)
}

// seedLoan inserts a baseline `active` loan record (no quote linkage).
func seedLoan(t *testing.T, ctx context.Context, store *Store, l *LoanRecord) {
	t.Helper()
	if err := store.UpsertLoan(ctx, l, 100, ""); err != nil {
		t.Fatalf("UpsertLoan: %v", err)
	}
}

func newLoan(suffix string, maturityTs int64, state string) *LoanRecord {
	return &LoanRecord{
		LoanID:                loanID("a" + suffix),
		BorrowerAddress:       borrower,
		State:                 state,
		PrincipalAtomic:       "100000000",
		FeeAtomic:             "5000000",
		DebtAtMaturityAtomic:  "105000000",
		OutstandingDebtAtomic: "105000000",
		SettlementAsset:       "0xusdc",
		OpenedAt:              time.Now().Unix() - 7200,
		MaturityTs:            maturityTs,
		CollateralHash:        "0x" + strings.Repeat("ab", 32),
		PolicyVersion:         1,
		HealthFactor:          "1.40000000",
	}
}

func TestStore_UpsertLoan_and_Get(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	now := time.Now().Unix()
	l := newLoan("01", now+3600, "active")
	tx := "0x" + strings.Repeat("f", 64)
	l.OpenedTxHash = &tx
	seedLoan(t, ctx, store, l)

	got, err := store.Get(ctx, l.LoanID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if got.State != "active" {
		t.Errorf("state = %q", got.State)
	}
	if got.OutstandingDebtAtomic != "105000000" {
		t.Errorf("outstanding = %q", got.OutstandingDebtAtomic)
	}
	if got.OpenedTxHash == nil || *got.OpenedTxHash != tx {
		t.Errorf("openedTx = %v", got.OpenedTxHash)
	}

	// Re-upserting with new health factor and a higher block number must merge.
	l.HealthFactor = "1.20000000"
	if err := store.UpsertLoan(ctx, l, 200, ""); err != nil {
		t.Fatalf("upsert 2: %v", err)
	}
	got2, _ := store.Get(ctx, l.LoanID)
	if got2.HealthFactor != "1.20000000" {
		t.Errorf("hf after re-upsert = %q", got2.HealthFactor)
	}
}

func TestStore_ListByBorrower_BadAddress(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	if _, err := store.ListByBorrower(context.Background(), "not-an-address"); err == nil {
		t.Errorf("expected error for bad address")
	}
	if _, err := store.ListPendingOpenSubmissions(context.Background(), "not-an-address"); err == nil {
		t.Errorf("expected error for pending pending submission lookup")
	}
}

func TestStore_ListByBorrower_OrdersByOpenedAtDesc(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	now := time.Now().Unix()
	older := newLoan("02", now+3600, "active")
	older.OpenedAt = now - 10000
	newer := newLoan("03", now+3600, "active")
	newer.OpenedAt = now - 100
	seedLoan(t, ctx, store, older)
	seedLoan(t, ctx, store, newer)

	got, err := store.ListByBorrower(ctx, borrower)
	if err != nil {
		t.Fatalf("ListByBorrower: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("got %d loans, want 2", len(got))
	}
	if got[0].LoanID != newer.LoanID {
		t.Errorf("expected newer loan first; got %q", got[0].LoanID)
	}
}

func TestStore_MarkRepaid(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	l := newLoan("04", time.Now().Unix()+3600, "active")
	seedLoan(t, ctx, store, l)

	if err := store.MarkRepaid(ctx, l.LoanID, "0xRepayTx", 555); err != nil {
		t.Fatalf("MarkRepaid: %v", err)
	}
	got, _ := store.Get(ctx, l.LoanID)
	if got.State != "closed_repaid" {
		t.Errorf("state = %q", got.State)
	}
	if got.CloseReason == nil || *got.CloseReason != "repaid" {
		t.Errorf("closeReason = %v", got.CloseReason)
	}
	if got.OutstandingDebtAtomic != "0" {
		t.Errorf("outstanding after repay = %q want 0", got.OutstandingDebtAtomic)
	}
}

func TestStore_MarkOverdue_thenListGraceExpired(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	now := time.Now().Unix()
	l := newLoan("05", now-3600, "active") // already matured
	seedLoan(t, ctx, store, l)

	graceEnds := now + 60
	if err := store.MarkOverdue(ctx, l.LoanID, now-3600, graceEnds, 600); err != nil {
		t.Fatalf("MarkOverdue: %v", err)
	}
	got, _ := store.Get(ctx, l.LoanID)
	if got.State != "overdue" {
		t.Errorf("state after MarkOverdue = %q", got.State)
	}
	if got.GracePeriodEndsAt == nil || *got.GracePeriodEndsAt != graceEnds {
		t.Errorf("gracePeriodEndsAt = %v", got.GracePeriodEndsAt)
	}

	// Grace hasn't expired yet → ListGraceExpired returns nothing.
	listed, err := store.ListGraceExpired(ctx, now, 10)
	if err != nil {
		t.Fatalf("ListGraceExpired: %v", err)
	}
	if len(listed) != 0 {
		t.Errorf("expected 0 expired loans, got %d", len(listed))
	}

	// Bump now past graceEnds.
	listed, _ = store.ListGraceExpired(ctx, graceEnds+1, 10)
	if len(listed) != 1 || listed[0].LoanID != l.LoanID {
		t.Errorf("expected 1 expired loan; got %v", listed)
	}

	// MarkOverdue on a non-active/pending/overdue loan is a no-op.
	if err := store.MarkLiquidationPlanned(ctx, l.LoanID); err != nil {
		t.Fatalf("plan: %v", err)
	}
	if err := store.MarkOverdue(ctx, l.LoanID, now-3600, graceEnds+999, 600); err != nil {
		t.Fatalf("noop MarkOverdue: %v", err)
	}
	got, _ = store.Get(ctx, l.LoanID)
	if got.State == "overdue" {
		t.Errorf("expected liquidation_pending; got %q", got.State)
	}
}

func TestStore_ListMaturedActive_picksOnlyActive(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	now := time.Now().Unix()

	matured := newLoan("06", now-100, "active")
	notYet := newLoan("07", now+1000, "active")
	closed := newLoan("08", now-100, "active")
	seedLoan(t, ctx, store, matured)
	seedLoan(t, ctx, store, notYet)
	seedLoan(t, ctx, store, closed)
	_ = store.MarkRepaid(ctx, closed.LoanID, "0xclosed", 1)

	got, err := store.ListMaturedActive(ctx, now, 50)
	if err != nil {
		t.Fatalf("ListMaturedActive: %v", err)
	}
	if len(got) != 1 || got[0].LoanID != matured.LoanID {
		var ids []string
		for _, l := range got {
			ids = append(ids, l.LoanID)
		}
		t.Errorf("expected only %q; got %v", matured.LoanID, ids)
	}

	// limit=0 → default 50.
	got2, _ := store.ListMaturedActive(ctx, now, 0)
	if len(got2) != 1 {
		t.Errorf("default limit broke listing; got %d", len(got2))
	}
}

func TestStore_MarkLiquidationTriggered_and_MarkLiquidated(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	now := time.Now().Unix()

	l := newLoan("09", now-1000, "active")
	seedLoan(t, ctx, store, l)
	if err := store.MarkOverdue(ctx, l.LoanID, now-1000, now-100, 700); err != nil {
		t.Fatalf("overdue: %v", err)
	}
	if err := store.MarkLiquidationTriggered(ctx, l.LoanID, now, 800); err != nil {
		t.Fatalf("trigger: %v", err)
	}
	got, _ := store.Get(ctx, l.LoanID)
	if got.State != "liquidation_pending" {
		t.Errorf("state = %q", got.State)
	}

	out := LiquidationOutcome{
		RecoveredUsdcAtomic: "104500000",
		OpsFeeAtomic:        "500000",
		SurplusToBorrower:   "0",
		LenderHaircutAtomic: "0",
		BadDebt:             false,
		ClosedTxHash:        "0xClosedTx",
		BlockNumber:         900,
	}
	if err := store.MarkLiquidated(ctx, l.LoanID, out); err != nil {
		t.Fatalf("MarkLiquidated: %v", err)
	}
	got, _ = store.Get(ctx, l.LoanID)
	if got.State != "closed_liquidated" {
		t.Errorf("state = %q", got.State)
	}
	if got.CloseReason == nil || *got.CloseReason != "liquidated" {
		t.Errorf("closeReason = %v", got.CloseReason)
	}
	if got.RecoveredUsdcAtomic == nil || *got.RecoveredUsdcAtomic != "104500000" {
		t.Errorf("recovered = %v", got.RecoveredUsdcAtomic)
	}
	if got.OpsFeeAtomic == nil || *got.OpsFeeAtomic != "500000" {
		t.Errorf("opsFee = %v", got.OpsFeeAtomic)
	}

	// Bad-debt branch.
	l2 := newLoan("0a", now-2000, "active")
	seedLoan(t, ctx, store, l2)
	bd := LiquidationOutcome{
		RecoveredUsdcAtomic: "70000000",
		OpsFeeAtomic:        "500000",
		SurplusToBorrower:   "0",
		LenderHaircutAtomic: "34500000",
		BadDebt:             true,
		ClosedTxHash:        "0xBadDebt",
		BlockNumber:         901,
	}
	if err := store.MarkLiquidated(ctx, l2.LoanID, bd); err != nil {
		t.Fatalf("MarkLiquidated bad: %v", err)
	}
	got2, _ := store.Get(ctx, l2.LoanID)
	if got2.State != "closed_bad_debt" {
		t.Errorf("state = %q", got2.State)
	}
	if !got2.BadDebt {
		t.Errorf("badDebt flag not set")
	}
	if got2.CloseReason == nil || *got2.CloseReason != "bad_debt" {
		t.Errorf("closeReason = %v", got2.CloseReason)
	}
}

func TestStore_SetReserveDrawn(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	l := newLoan("0b", time.Now().Unix()+3600, "active")
	seedLoan(t, ctx, store, l)

	// noop on empty ID.
	if err := store.SetReserveDrawn(ctx, "", "100"); err != nil {
		t.Errorf("noop expected, got %v", err)
	}
	if err := store.SetReserveDrawn(ctx, l.LoanID, "12345"); err != nil {
		t.Fatalf("SetReserveDrawn: %v", err)
	}
	got, _ := store.Get(ctx, l.LoanID)
	if got.ReserveDrawnAtomic == nil || *got.ReserveDrawnAtomic != "12345" {
		t.Errorf("reserveDrawn = %v", got.ReserveDrawnAtomic)
	}
}

func TestStore_RecordOpenSubmission_and_Repay(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	if err := store.RecordOpenSubmission(ctx, "", "0x123"); err == nil {
		t.Errorf("expected error on empty quote id")
	}
	if err := store.RecordOpenSubmission(ctx, "q1", ""); err == nil {
		t.Errorf("expected error on empty tx hash")
	}

	qid := uuid.NewString()
	tx := "0x" + strings.Repeat("c", 64)
	if err := store.RecordOpenSubmission(ctx, qid, tx); err != nil {
		t.Fatalf("RecordOpenSubmission: %v", err)
	}
	// Idempotent: second insert no-ops.
	if err := store.RecordOpenSubmission(ctx, qid, tx); err != nil {
		t.Fatalf("RecordOpenSubmission idempotent: %v", err)
	}

	// RecordRepaySubmission with bogus loan ID still succeeds (no FK to loans
	// from loan_events when loan_id is null).
	if err := store.RecordRepaySubmission(ctx, "", "0xRepay"); err != nil {
		t.Fatalf("RecordRepaySubmission: %v", err)
	}

	// ListUnindexedOpenSubmissionTxHashes returns the tx.
	got, _ := store.ListUnindexedOpenSubmissionTxHashes(ctx)
	if len(got) != 1 || !strings.EqualFold(got[0], tx) {
		t.Errorf("expected single tx %q got %v", tx, got)
	}

	min, err := store.MinOpenSubmissionBlock(ctx)
	if err != nil {
		t.Fatalf("MinOpenSubmissionBlock: %v", err)
	}
	if min != 0 {
		// open_submission rows are inserted with block_number=0; the WHERE
		// clause filters block_number > 0, so we expect 0.
		t.Errorf("min block = %d, want 0 (no positive blocks yet)", min)
	}
}

func TestStore_AppendEvent_idempotent(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	tx := "0x" + strings.Repeat("e", 64)
	if err := store.AppendEvent(ctx, "", "TestEv", 10, tx, 3, EventPayload{"x": 1}); err != nil {
		t.Fatalf("AppendEvent 1: %v", err)
	}
	if err := store.AppendEvent(ctx, "", "TestEv", 10, tx, 3, EventPayload{"x": 1}); err != nil {
		t.Fatalf("AppendEvent dedupe: %v", err)
	}
	var n int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM loan_events WHERE tx_hash=$1`, strings.ToLower(tx)).Scan(&n); err != nil {
		t.Fatalf("count: %v", err)
	}
	if n != 1 {
		t.Errorf("expected 1 row after dedupe; got %d", n)
	}
}

func TestStore_SetLastEventBlock_takesMax(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	if err := store.SetLastEventBlock(ctx, "LoanManager", 100); err != nil {
		t.Fatal(err)
	}
	if err := store.SetLastEventBlock(ctx, "LoanManager", 50); err != nil {
		t.Fatal(err)
	}
	got, err := store.LastEventBlock(ctx, "LoanManager", 0)
	if err != nil {
		t.Fatal(err)
	}
	if got != 100 {
		t.Errorf("expected 100 (GREATEST), got %d", got)
	}
	got, _ = store.LastEventBlock(ctx, "NotSet", 42)
	if got != 42 {
		t.Errorf("expected default 42, got %d", got)
	}
	has, err := store.HasReconcilerState(ctx, "LoanManager")
	if err != nil || !has {
		t.Errorf("expected has=true err=nil; got %v %v", has, err)
	}
	has, _ = store.HasReconcilerState(ctx, "Nope")
	if has {
		t.Errorf("expected has=false")
	}
}

func TestStore_RecordOriginationFee_DefersAndCollects(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	l := newLoan("0c", time.Now().Unix()+1800, "active")
	seedLoan(t, ctx, store, l)

	// Zero fee → noop.
	if err := store.RecordOriginationFeeDeferred(ctx, l.LoanID, "0"); err != nil {
		t.Fatalf("zero fee: %v", err)
	}
	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM loan_fee_ledger WHERE loan_id=$1`, l.LoanID).Scan(&n)
	if n != 0 {
		t.Errorf("expected no fee row for zero fee; got %d", n)
	}

	if err := store.RecordOriginationFeeDeferred(ctx, l.LoanID, "1000000"); err != nil {
		t.Fatalf("RecordOriginationFeeDeferred: %v", err)
	}
	// 60/30/10 split: 600000 / 300000 / 100000
	var lender, treasury, reserve string
	if err := pool.QueryRow(ctx, `
        SELECT lender_share_atomic::text, treasury_share_atomic::text, reserve_share_atomic::text
          FROM loan_fee_ledger WHERE loan_id=$1`, l.LoanID).
		Scan(&lender, &treasury, &reserve); err != nil {
		t.Fatalf("scan: %v", err)
	}
	if lender != "600000" || treasury != "300000" || reserve != "100000" {
		t.Errorf("split = %q/%q/%q (want 600000/300000/100000)", lender, treasury, reserve)
	}

	// Re-record overwrites.
	if err := store.RecordOriginationFeeDeferred(ctx, l.LoanID, "2000000"); err != nil {
		t.Fatalf("re-record: %v", err)
	}
	_ = pool.QueryRow(ctx, `SELECT lender_share_atomic::text FROM loan_fee_ledger WHERE loan_id=$1`, l.LoanID).Scan(&lender)
	if lender != "1200000" {
		t.Errorf("after overwrite lender = %q", lender)
	}

	// Collect.
	if err := store.MarkOriginationFeeCollected(ctx, l.LoanID, "0xRepay"); err != nil {
		t.Fatalf("collect: %v", err)
	}
	var status, collTx string
	_ = pool.QueryRow(ctx, `SELECT status, collected_tx_hash FROM loan_fee_ledger WHERE loan_id=$1`, l.LoanID).
		Scan(&status, &collTx)
	if status != "collected" {
		t.Errorf("status = %q", status)
	}
	if !strings.EqualFold(collTx, "0xRepay") {
		t.Errorf("collected_tx = %q", collTx)
	}

	// Bad fee atomic.
	if err := store.RecordOriginationFeeDeferred(ctx, l.LoanID, "not-a-number"); err == nil {
		t.Errorf("expected error parsing fee")
	}
}

func TestStore_UpsertCollateral_and_Load(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	l := newLoan("0d", time.Now().Unix()+1800, "active")
	seedLoan(t, ctx, store, l)

	legs := []CollateralLeg{
		{
			ConditionID:      "0xcond1",
			YesTokenID:       "111",
			NoTokenID:        "222",
			YesQtyAtomic:     "300000000",
			NoQtyAtomic:      "0",
			FloorPairsAtomic: "0",
			ResidualAtomic:   "300000000",
			ResidualSide:     "YES",
			Source:           "polymarket",
		},
		{
			ConditionID:      "0xcond2",
			YesTokenID:       "333",
			NoTokenID:        "444",
			YesQtyAtomic:     "100000000",
			NoQtyAtomic:      "100000000",
			FloorPairsAtomic: "100000000",
			ResidualAtomic:   "0",
			Source:           "polymarket",
		},
	}
	if err := store.UpsertCollateral(ctx, l.LoanID, legs); err != nil {
		t.Fatalf("UpsertCollateral: %v", err)
	}
	// Upsert again → ON CONFLICT update.
	legs[0].FloorPairsAtomic = "50000000"
	if err := store.UpsertCollateral(ctx, l.LoanID, legs); err != nil {
		t.Fatalf("UpsertCollateral 2: %v", err)
	}
	got, err := store.LoadCollateral(ctx, l.LoanID)
	if err != nil {
		t.Fatalf("LoadCollateral: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("len = %d", len(got))
	}

	// ListLoansMissingCollateral excludes loans that now have legs.
	missing, err := store.ListLoansMissingCollateral(ctx, 5)
	if err != nil {
		t.Fatalf("ListLoansMissingCollateral: %v", err)
	}
	for _, id := range missing {
		if id == l.LoanID {
			t.Errorf("expected %q to be hidden after collateral seed", l.LoanID)
		}
	}

	// UpdateCollateralHash only writes when current is empty or zero.
	if err := store.UpdateCollateralHash(ctx, l.LoanID, "0xNEWHASH"); err != nil {
		t.Fatalf("UpdateCollateralHash: %v", err)
	}
	got2, _ := store.Get(ctx, l.LoanID)
	if got2.CollateralHash != l.CollateralHash {
		t.Errorf("expected hash to remain (already set); got %q", got2.CollateralHash)
	}
}

func TestStore_QuoteIDForOpenedTx(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	tx := "0x" + strings.Repeat("9", 64)
	id := uuid.NewString()
	seedQuote(t, pool, id, tx)
	got, err := store.QuoteIDForOpenedTx(ctx, tx)
	if err != nil {
		t.Fatalf("QuoteIDForOpenedTx: %v", err)
	}
	if got != id {
		t.Errorf("got %q want %q", got, id)
	}
	if _, err := store.QuoteIDForOpenedTx(ctx, "0xMissing"); !db.IsNoRows(err) {
		t.Errorf("expected ErrNoRows; got %v", err)
	}
}

func TestStore_ListPendingOpenSubmissions(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()

	tx := "0x" + strings.Repeat("8", 64)
	id := uuid.NewString()
	seedQuote(t, pool, id, "")
	if err := store.RecordOpenSubmission(ctx, id, tx); err != nil {
		t.Fatalf("record: %v", err)
	}
	pending, err := store.ListPendingOpenSubmissions(ctx, borrower)
	if err != nil {
		t.Fatalf("ListPendingOpenSubmissions: %v", err)
	}
	if len(pending) != 1 {
		t.Fatalf("got %d pending; want 1", len(pending))
	}
	if pending[0].QuoteID != id {
		t.Errorf("quote id = %q", pending[0].QuoteID)
	}
}

// ───── helpers for quote-tied tests ─────

func seedQuote(t *testing.T, pool *db.Pool, quoteID, consumedTx string) {
	t.Helper()
	ctx := context.Background()

	// portfolio_snapshots row first — FK target for quotes.snapshot_id.
	snapID := uuid.NewString()
	if _, err := pool.Exec(ctx, `
        INSERT INTO portfolio_snapshots (
            snapshot_id, address, source,
            floor_atomic, risk_atomic, unsupported_atomic, borrowable_atomic,
            snapshot_hash, breakdown_hash, observed_at_unix, legs_json, policy_version)
        VALUES ($1, $2, 'polymarket',
                0, 0, 0, 0,
                'h', 'bh', $3, '{}'::jsonb, 1)`,
		snapID, borrowerLC, time.Now().Unix()); err != nil {
		t.Fatalf("snapshot: %v", err)
	}

	var consumed any
	if consumedTx != "" {
		consumed = strings.ToLower(consumedTx)
	}
	if _, err := pool.Exec(ctx, `
        INSERT INTO quotes (
            quote_id, borrower, snapshot_id,
            principal_atomic, fee_atomic, debt_at_maturity,
            collateral_hash, policy_version, nonce,
            maturity_ts, expires_at, settlement_asset,
            digest_hex, signature_hex, bundle_json,
            state, consumed_tx_hash)
        VALUES ($1, $2, $3,
                100, 5, 105,
                'h', 1, $4,
                $5, $6, '0xusdc',
                'd', 's', '{}'::jsonb,
                'pending', $7)`,
		quoteID, borrowerLC, snapID, uuid.NewString(),
		time.Now().Add(1*time.Hour).Unix(),
		time.Now().Add(1*time.Hour).Unix(), consumed); err != nil {
		t.Fatalf("quote: %v", err)
	}
}

// ensure pgxpool is referenced (compile-time guard against stale imports).
var _ *pgxpool.Pool

func TestStore_ListGraceExpired_DefaultLimit(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	now := time.Now().Unix()
	l := newLoan("11", now-3600, "active")
	seedLoan(t, ctx, store, l)
	if err := store.MarkOverdue(ctx, l.LoanID, now-3600, now-100, 999); err != nil {
		t.Fatal(err)
	}
	got, err := store.ListGraceExpired(ctx, now, 0) // hits the default-limit branch.
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 {
		t.Errorf("expected 1, got %d", len(got))
	}
}

func TestStore_ListLoansMissingCollateral_DefaultLimit(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	ctx := context.Background()
	l := newLoan("12", time.Now().Unix()+1000, "active")
	seedLoan(t, ctx, store, l)
	got, err := store.ListLoansMissingCollateral(ctx, 0) // default-limit branch.
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0] != l.LoanID {
		t.Errorf("got %v want [%q]", got, l.LoanID)
	}
}

// TestStore_RecordRepaySubmission_AfterPoolClose covers the error path: closing
// the pool guarantees Exec() returns an error rather than silently succeeding.
func TestStore_RecordRepaySubmission_OnClosedPool(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	pool.Close()
	if err := store.RecordRepaySubmission(context.Background(), "0xLoan", "0xTx"); err == nil {
		t.Errorf("expected error on closed pool")
	}
}

func TestStore_LastEventBlock_DBErrorPropagates(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	pool.Close()
	if _, err := store.LastEventBlock(context.Background(), "X", 0); err == nil {
		t.Errorf("expected error on closed pool")
	}
}

func TestStore_MinOpenSubmissionBlock_EmptyReturnsZero(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	got, err := store.MinOpenSubmissionBlock(context.Background())
	if err != nil || got != 0 {
		t.Errorf("got %d err=%v; want 0,nil", got, err)
	}
}

// ───── DB error wraps for every list/get on a closed pool ─────
//
// These tests fire each query against an intentionally-closed pool to exercise
// the `if err != nil { return …, fmt.Errorf(…) }` wrappers that otherwise sit
// behind the happy-path branches.

func TestStore_ListAndGet_OnClosedPool(t *testing.T) {
	pool := testdb.Open(t)
	store := NewStore(pool)
	pool.Close()
	ctx := context.Background()

	if _, err := store.Get(ctx, "0xabcd"); err == nil {
		t.Errorf("Get expected err on closed pool")
	}
	if _, err := store.ListByBorrower(ctx, "0xabcd"); err == nil {
		t.Errorf("ListByBorrower expected err on closed pool")
	}
	if _, err := store.LoadCollateral(ctx, "0xabcd"); err == nil {
		t.Errorf("LoadCollateral expected err on closed pool")
	}
	if _, err := store.ListMaturedActive(ctx, time.Now().Unix(), 10); err == nil {
		t.Errorf("ListMaturedActive expected err on closed pool")
	}
	if _, err := store.ListGraceExpired(ctx, time.Now().Unix(), 10); err == nil {
		t.Errorf("ListGraceExpired expected err on closed pool")
	}
	if _, err := store.ListUnindexedOpenSubmissionTxHashes(ctx); err == nil {
		t.Errorf("ListUnindexedOpenSubmissionTxHashes expected err on closed pool")
	}
	if _, err := store.ListPendingOpenSubmissions(ctx, "0xfeed"); err == nil {
		t.Errorf("ListPendingOpenSubmissions expected err on closed pool")
	}
	if _, err := store.ListLoansMissingCollateral(ctx, 10); err == nil {
		t.Errorf("ListLoansMissingCollateral expected err on closed pool")
	}
	if _, err := store.MinOpenSubmissionBlock(ctx); err == nil {
		t.Errorf("MinOpenSubmissionBlock expected err on closed pool")
	}
	if err := store.UpsertLoan(ctx, newLoan("closed", time.Now().Unix()+3600, "active"), 100, "0xtx"); err == nil {
		t.Errorf("UpsertLoan expected err on closed pool")
	}
	if err := store.UpsertCollateral(ctx, "0xloan", []CollateralLeg{{ConditionID: "c", YesTokenID: "1", NoTokenID: "2", YesQtyAtomic: "0", NoQtyAtomic: "0", FloorPairsAtomic: "0", ResidualAtomic: "0", Source: "polymarket"}}); err == nil {
		t.Errorf("UpsertCollateral expected err on closed pool")
	}
	if err := store.RecordOpenSubmission(ctx, "q1", "0xtx"); err == nil {
		t.Errorf("RecordOpenSubmission expected err on closed pool")
	}
}
