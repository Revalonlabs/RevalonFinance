package lendingpool

import (
	"context"
	"testing"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/testdb"
)

const testLender = "0x69b54DB3F0E80EcE0a73Ca253da47a550054C497"

func newSvc(t *testing.T) *Service {
	t.Helper()
	pool := testdb.Open(t)
	return NewService(pool, &contracts.Client{})
}

func TestRecordSubmission_RoundTrip(t *testing.T) {
	svc := newSvc(t)
	ctx := context.Background()
	tx := "0x" + repeatHex("11", 32)

	if err := svc.RecordSubmission(ctx, testLender, SubmissionDeposit, tx, "10000000"); err != nil {
		t.Fatalf("RecordSubmission: %v", err)
	}

	pending, err := svc.ListUnindexedSubmissions(ctx, 10)
	if err != nil {
		t.Fatalf("ListUnindexedSubmissions: %v", err)
	}
	if len(pending) != 1 {
		t.Fatalf("expected 1 pending row; got %d", len(pending))
	}
	got := pending[0]
	if got.Kind != SubmissionDeposit {
		t.Errorf("kind: got %q want %q", got.Kind, SubmissionDeposit)
	}
	if got.TxHash != tx {
		t.Errorf("tx_hash: got %s want %s", got.TxHash, tx)
	}
	if got.AmountAtomic != "10000000" {
		t.Errorf("amount: got %s want 10000000", got.AmountAtomic)
	}
	// Address must be normalised to lowercase to match ApplyDeposit's keying.
	wantLower := "0x69b54db3f0e80ece0a73ca253da47a550054c497"
	if got.LenderAddress != wantLower {
		t.Errorf("lender: got %s want %s (lowercased)", got.LenderAddress, wantLower)
	}
}

func TestRecordSubmission_IsIdempotent(t *testing.T) {
	svc := newSvc(t)
	ctx := context.Background()
	tx := "0x" + repeatHex("22", 32)

	for i := 0; i < 3; i++ {
		if err := svc.RecordSubmission(ctx, testLender, SubmissionWithdraw, tx, "5000000000"); err != nil {
			t.Fatalf("RecordSubmission attempt %d: %v", i, err)
		}
	}
	pending, _ := svc.ListUnindexedSubmissions(ctx, 10)
	if len(pending) != 1 {
		t.Fatalf("ON CONFLICT (tx_hash) DO NOTHING failed: got %d rows", len(pending))
	}
}

func TestMarkSubmissionIndexed_RemovesFromPending(t *testing.T) {
	svc := newSvc(t)
	ctx := context.Background()
	tx := "0x" + repeatHex("33", 32)

	if err := svc.RecordSubmission(ctx, testLender, SubmissionDeposit, tx, "0"); err != nil {
		t.Fatalf("RecordSubmission: %v", err)
	}
	pending, _ := svc.ListUnindexedSubmissions(ctx, 10)
	if len(pending) != 1 {
		t.Fatalf("setup failed: got %d pending", len(pending))
	}

	if err := svc.MarkSubmissionIndexed(ctx, pending[0].ID); err != nil {
		t.Fatalf("MarkSubmissionIndexed: %v", err)
	}
	pending2, _ := svc.ListUnindexedSubmissions(ctx, 10)
	if len(pending2) != 0 {
		t.Errorf("expected pending list empty after mark; got %d", len(pending2))
	}

	// Re-marking is a no-op (not an error).
	if err := svc.MarkSubmissionIndexed(ctx, pending[0].ID); err != nil {
		t.Errorf("re-mark should be a no-op; got %v", err)
	}
}

func TestRecordSubmission_RejectsBadInput(t *testing.T) {
	svc := newSvc(t)
	ctx := context.Background()
	tx := "0x" + repeatHex("44", 32)

	cases := []struct {
		name    string
		lender  string
		kind    SubmissionKind
		tx      string
		amount  string
		wantErr bool
	}{
		{"bad address", "not-an-address", SubmissionDeposit, tx, "0", true},
		{"bad kind", testLender, SubmissionKind("teleport"), tx, "0", true},
		{"empty tx", testLender, SubmissionDeposit, "", "0", true},
		{"bad amount", testLender, SubmissionDeposit, tx, "twelve", true},
		{"empty amount ok (defaults to 0)", testLender, SubmissionDeposit, tx, "", false},
	}
	for _, tc := range cases {
		err := svc.RecordSubmission(ctx, tc.lender, tc.kind, tc.tx, tc.amount)
		gotErr := err != nil
		if gotErr != tc.wantErr {
			t.Errorf("%s: err=%v wantErr=%v", tc.name, err, tc.wantErr)
		}
	}
}

func TestListUnindexedSubmissions_LimitDefaults(t *testing.T) {
	svc := newSvc(t)
	ctx := context.Background()
	for i := 0; i < 3; i++ {
		tx := "0x" + repeatHex("ab", 31) + hexByte(byte(i))
		if err := svc.RecordSubmission(ctx, testLender, SubmissionDeposit, tx, "0"); err != nil {
			t.Fatalf("seed %d: %v", i, err)
		}
	}
	// Negative limit falls back to internal default (100); should return all 3.
	out, err := svc.ListUnindexedSubmissions(ctx, -1)
	if err != nil {
		t.Fatalf("ListUnindexedSubmissions: %v", err)
	}
	if len(out) != 3 {
		t.Errorf("expected 3 pending; got %d", len(out))
	}
}

func repeatHex(b string, n int) string {
	out := make([]byte, 0, len(b)*n)
	for i := 0; i < n; i++ {
		out = append(out, b...)
	}
	return string(out)
}

func hexByte(b byte) string {
	const hex = "0123456789abcdef"
	return string([]byte{hex[b>>4], hex[b&0x0f]})
}
