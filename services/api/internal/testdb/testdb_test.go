package testdb

import (
	"context"
	"testing"
	"time"
)

// TestOpen_StartsAndMigrates is a smoke test that verifies the shared
// container boots and all migrations apply cleanly.
func TestOpen_StartsAndMigrates(t *testing.T) {
	pool := Open(t)

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	var n int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM information_schema.tables
                  WHERE table_schema = 'public'
                    AND table_name IN ('loans','liquidation_plans','keeper_jobs','bad_debt_ledger','uma_requests')`).
		Scan(&n); err != nil {
		t.Fatalf("table-count query: %v", err)
	}
	if n != 5 {
		t.Fatalf("expected 5 core tables, found %d", n)
	}

	// Reset should leave the DB usable.
	resetSchema(t, pool)
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM loans`).Scan(&n); err != nil {
		t.Fatalf("loans count: %v", err)
	}
	if n != 0 {
		t.Fatalf("expected loans empty after reset, got %d", n)
	}
}
