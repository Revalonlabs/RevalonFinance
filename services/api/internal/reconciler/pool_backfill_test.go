package reconciler

import (
	"context"
	"testing"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/testdb"
)

const poolBackfillLender = "0x69b54DB3F0E80EcE0a73Ca253da47a550054C497"

// Empty pending list → fast no-op. Most ticks hit this path.
func TestPoolBackfill_NoPendingIsNoop(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)

	if err := r.backfillPendingPoolSubmissions(context.Background()); err != nil {
		t.Fatalf("backfill (empty pending): %v", err)
	}
}

// Missing LendingPool address in the chain client → fast no-op (e.g. local dev
// without contracts deployed). Must not panic or hit the DB.
func TestPoolBackfill_NoLendingPoolAddrIsNoop(t *testing.T) {
	pool := testdb.Open(t)
	r := newReconciler(t, pool)
	// newReconciler already gives an empty chain client; make sure that
	// state short-circuits before we ever touch the submissions list.
	if err := r.backfillPendingPoolSubmissions(context.Background()); err != nil {
		t.Fatalf("backfill (no pool addr): %v", err)
	}
}

// Receipt returns null (tx not yet mined or RPC hiccup) → row stays pending,
// no DB writes to lender_positions. This is the same defensive shape as
// `TestBackfillPendingOpenSubmissions_ContinuesOnReceiptError`.
func TestPoolBackfill_NilReceiptKeepsRowPending(t *testing.T) {
	pool := testdb.Open(t)
	stub := newStub().
		on("eth_chainId", func() any { return "0x13882" }).
		on("eth_getTransactionReceipt", func() any { return nil }).
		on("net_version", func() any { return "80002" })
	srv := stub.serve(t)
	client, err := contracts.Dial(context.Background(), srv.URL, 80002, contracts.Addresses{
		LendingPool: "0x000000000000000000000000000000000000c001",
	})
	if err != nil {
		t.Fatalf("Dial: %v", err)
	}
	t.Cleanup(client.Close)

	r := newReconciler(t, pool)
	r.chain = client
	// newReconciler builds the lendingpool service against an empty
	// contracts.Client — rewire it to the live test DB pool so the store
	// methods can write.
	r.pool = lendingpool.NewService(pool, client)

	ctx := context.Background()
	tx := "0x" + repeatHex("ab", 32)
	if err := r.pool.RecordSubmission(ctx, poolBackfillLender, lendingpool.SubmissionWithdraw, tx, "10000000"); err != nil {
		t.Fatalf("RecordSubmission: %v", err)
	}

	if err := r.backfillPendingPoolSubmissions(ctx); err != nil {
		t.Fatalf("backfill: %v", err)
	}

	// Row must remain pending — next tick should retry.
	pending, err := r.pool.ListUnindexedSubmissions(ctx, 10)
	if err != nil {
		t.Fatalf("ListUnindexedSubmissions: %v", err)
	}
	if len(pending) != 1 {
		t.Errorf("expected row to stay pending on nil receipt; got %d pending", len(pending))
	}
}

func repeatHex(b string, n int) string {
	out := make([]byte, 0, len(b)*n)
	for i := 0; i < n; i++ {
		out = append(out, b...)
	}
	return string(out)
}
