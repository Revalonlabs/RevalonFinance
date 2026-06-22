// Package db wraps pgxpool with hand-written SQL. No ORM.
package db

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Pool is the shared connection pool.
type Pool struct {
	*pgxpool.Pool
}

// Open creates a pgxpool with sensible defaults.
func Open(ctx context.Context, dsn string) (*Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("db: parse dsn: %w", err)
	}
	applyPoolTuning(cfg)
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("db: connect: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("db: ping: %w", err)
	}
	return &Pool{Pool: pool}, nil
}

// OpenWithFallback tries each DSN in order. Returns the pool and the index of
// the URL that connected (0 = primary). On Neon free tier the primary often
// hits compute quota; fallbacks are fresh projects in a rotation pool.
func OpenWithFallback(ctx context.Context, urls []string) (*Pool, int, error) {
	if len(urls) == 0 {
		return nil, -1, errors.New("db: no database URLs configured")
	}
	var lastErr error
	for i, dsn := range urls {
		pool, err := Open(ctx, dsn)
		if err == nil {
			return pool, i, nil
		}
		lastErr = err
		if !IsRetryableConnectErr(err) && i == 0 && len(urls) == 1 {
			break
		}
	}
	if lastErr == nil {
		lastErr = errors.New("db: all database URLs failed")
	}
	return nil, -1, fmt.Errorf("db: all %d database URL(s) failed: %w", len(urls), lastErr)
}

// IsRetryableConnectErr reports whether another DSN in the rotation pool may work.
func IsRetryableConnectErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "compute time quota") ||
		strings.Contains(msg, "exceeded") ||
		strings.Contains(msg, "connection refused") ||
		strings.Contains(msg, "timeout") ||
		strings.Contains(msg, "too many connections") ||
		strings.Contains(msg, "xx000")
}

func applyPoolTuning(cfg *pgxpool.Config) {
	maxConns := int32(12)
	minConns := int32(2)
	if v := os.Getenv("DATABASE_MAX_CONNS"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 32); err == nil && n > 0 {
			maxConns = int32(n)
		}
	}
	if os.Getenv("DATABASE_SCALE_TO_ZERO") == "1" {
		minConns = 0
		if maxConns > 8 {
			maxConns = 8
		}
	}
	if v := os.Getenv("DATABASE_MIN_CONNS"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 32); err == nil && n >= 0 {
			minConns = int32(n)
		}
	}
	cfg.MaxConns = maxConns
	cfg.MinConns = minConns
	cfg.MaxConnLifetime = 30 * time.Minute
	cfg.MaxConnIdleTime = 5 * time.Minute
	cfg.HealthCheckPeriod = 30 * time.Second
}

// Migrate runs every migration file in `dir` whose name has not been recorded
// in `schema_migrations` yet. Files are applied in lexicographic order.
//
// The migrations table is created lazily.
func Migrate(ctx context.Context, p *Pool, dir string) error {
	if _, err := p.Exec(ctx, `
        CREATE TABLE IF NOT EXISTS schema_migrations (
            filename TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`); err != nil {
		return fmt.Errorf("db: ensure migrations table: %w", err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("db: read migrations dir: %w", err)
	}
	files := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".sql") {
			files = append(files, e.Name())
		}
	}
	sort.Strings(files)

	for _, f := range files {
		var exists bool
		err := p.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE filename=$1)`, f).Scan(&exists)
		if err != nil {
			return fmt.Errorf("db: check migration %s: %w", f, err)
		}
		if exists {
			continue
		}

		body, err := os.ReadFile(filepath.Join(dir, f))
		if err != nil {
			return fmt.Errorf("db: read %s: %w", f, err)
		}

		tx, err := p.BeginTx(ctx, pgx.TxOptions{})
		if err != nil {
			return fmt.Errorf("db: begin migration %s: %w", f, err)
		}
		if _, err := tx.Exec(ctx, string(body)); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("db: apply %s: %w", f, err)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO schema_migrations (filename) VALUES ($1)`, f); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("db: record %s: %w", f, err)
		}
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("db: commit %s: %w", f, err)
		}
	}
	return nil
}

// IsNoRows returns true for pgx no-rows errors.
func IsNoRows(err error) bool {
	return errors.Is(err, pgx.ErrNoRows)
}
