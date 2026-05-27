// Package testdb spawns an ephemeral Postgres for integration tests.
//
// We use github.com/fergusstrange/embedded-postgres, which downloads a
// pre-built PostgreSQL binary (cached under ~/.embedded-postgres-go) and
// runs it as a child process. No Docker required, no slow image pulls, no
// flaky credential helpers.
//
// Usage:
//
//	func TestStuff(t *testing.T) {
//	    pool := testdb.Open(t)
//	    // ... pool is a *db.Pool, ready to use ...
//	}
//
// The Postgres instance is cached at process scope — the first test pays
// ~3s of startup, every subsequent test resets the schema in <50ms by
// TRUNCATEing every test-owned table.
//
// To re-use an externally-managed PG (e.g. CI), set TEST_DATABASE_URL and
// the helper will skip the embedded process entirely.
package testdb

import (
	"context"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
	"time"

	embeddedpg "github.com/fergusstrange/embedded-postgres"

	"github.com/revalon/api/internal/db"
)

var (
	once      sync.Once
	sharedDSN string
	sharedErr error
	// holding a process-wide reference keeps the GC from finalising the
	// embedded postgres instance under us.
	sharedPG *embeddedpg.EmbeddedPostgres
)

// Open returns a fresh *db.Pool pointing at the shared Postgres test
// instance. Tables owned by the application are TRUNCATEd between tests so
// data is isolated even though the server is reused.
func Open(t *testing.T) *db.Pool {
	t.Helper()
	dsn := startShared(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	p, err := db.Open(ctx, dsn)
	if err != nil {
		t.Fatalf("testdb: open: %v", err)
	}
	t.Cleanup(func() { p.Close() })

	resetSchema(t, p)
	return p
}

// Shutdown stops the shared embedded Postgres if one was started. Safe to
// call multiple times. Test packages should invoke this from their TestMain
// so the postgres child process (and its SHM segment) is released cleanly.
func Shutdown() {
	if sharedPG != nil {
		_ = sharedPG.Stop()
		sharedPG = nil
	}
}

// MigrationsDir returns the canonical path to the migrations folder.
func MigrationsDir() string {
	_, here, _, _ := runtime.Caller(0)
	return filepath.Clean(filepath.Join(filepath.Dir(here), "..", "..", "migrations"))
}

func startShared(t *testing.T) string {
	once.Do(func() {
		if external := os.Getenv("TEST_DATABASE_URL"); external != "" {
			sharedDSN = external
			if err := runMigrations(sharedDSN); err != nil {
				sharedErr = err
			}
			return
		}

		port, err := freePort()
		if err != nil {
			sharedErr = fmt.Errorf("testdb: free port: %w", err)
			return
		}

		runtimePath, err := os.MkdirTemp("", "revalon-pg-")
		if err != nil {
			sharedErr = fmt.Errorf("testdb: tempdir: %w", err)
			return
		}

		pg := embeddedpg.NewDatabase(
			embeddedpg.DefaultConfig().
				Version(embeddedpg.V15).
				Database("revalon_test").
				Username("revalon").
				Password("revalon_test_secret").
				Port(uint32(port)).
				RuntimePath(runtimePath).
				StartTimeout(60 * time.Second),
		)
		if err := pg.Start(); err != nil {
			sharedErr = fmt.Errorf("testdb: pg.Start: %w", err)
			return
		}
		sharedPG = pg
		sharedDSN = fmt.Sprintf("postgres://revalon:revalon_test_secret@127.0.0.1:%d/revalon_test?sslmode=disable", port)

		if err := runMigrations(sharedDSN); err != nil {
			sharedErr = err
			return
		}
	})

	if sharedErr != nil {
		t.Skipf("testdb unavailable: %v", sharedErr)
	}
	return sharedDSN
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

func runMigrations(dsn string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	p, err := db.Open(ctx, dsn)
	if err != nil {
		return fmt.Errorf("testdb: open for migrate: %w", err)
	}
	defer p.Close()
	if err := db.Migrate(ctx, p, MigrationsDir()); err != nil {
		return fmt.Errorf("testdb: migrate: %w", err)
	}
	return nil
}

// resetSchema TRUNCATEs every application-owned table between tests.
// schema_migrations and system_config are left intact (seeded by 001).
func resetSchema(t *testing.T, p *db.Pool) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tables := []string{
		"audit_events",
		"bad_debt_ledger",
		"keeper_jobs",
		"liquidation_steps",
		"liquidation_plans",
		"loan_fee_ledger",
		"kalshi_collateral",
		"loan_collateral",
		"loan_events",
		"loans",
		"quotes",
		"portfolio_snapshots",
		"markets",
		"lender_positions",
		"lender_pool_submissions",
		"pool_apy_points",
		"kalshi_api_keys",
		"uma_requests",
		"reconciler_state",
	}
	if _, err := p.Exec(ctx, "TRUNCATE TABLE "+joinIdent(tables)+" RESTART IDENTITY CASCADE"); err != nil {
		t.Fatalf("testdb: reset: %v", err)
	}
	if _, err := p.Exec(ctx, `
        UPDATE pool_state SET
            total_deposits_atomic = 0,
            total_lender_assets_atomic = 0,
            deployed_capital_atomic = 0,
            reserve_fund_atomic = 0,
            treasury_paid_atomic = 0,
            rl_usdc_supply_atomic = 0,
            exchange_rate_e18 = 1000000000000000000,
            apy_bps = 0,
            utilisation_bps = 0,
            zone = 'idle',
            last_event_block = NULL,
            last_updated_at = now()
        WHERE id = 1`); err != nil {
		t.Fatalf("testdb: reset pool: %v", err)
	}
}

func joinIdent(names []string) string {
	out := ""
	for i, n := range names {
		if i > 0 {
			out += ", "
		}
		out += n
	}
	return out
}
