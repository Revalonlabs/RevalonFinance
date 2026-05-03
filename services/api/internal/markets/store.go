// Package markets is a pgx-backed store for the admin-managed market allowlist.
package markets

import (
	"context"
	"fmt"
	"math/big"

	"github.com/revalon/api/internal/db"
)

// Market is one allowlisted prediction market.
type Market struct {
	ConditionID    string
	Title          string
	YesTokenID     string
	NoTokenID      string
	Source         string
	Status         string
	MaturityTs     int64
	LtvOverrideBps *int
	Notes          string
}

type Store struct{ db *db.Pool }

func NewStore(p *db.Pool) *Store { return &Store{db: p} }

func (s *Store) GetByCondition(ctx context.Context, conditionID string) (*Market, error) {
	row := s.db.QueryRow(ctx, `
        SELECT condition_id, title, yes_token_id::text, no_token_id::text, source, status,
               maturity_ts, ltv_override_bps, COALESCE(notes,'')
          FROM markets WHERE condition_id = $1`, conditionID)
	m := &Market{}
	var ltv *int
	if err := row.Scan(&m.ConditionID, &m.Title, &m.YesTokenID, &m.NoTokenID,
		&m.Source, &m.Status, &m.MaturityTs, &ltv, &m.Notes); err != nil {
		return nil, err
	}
	m.LtvOverrideBps = ltv
	return m, nil
}

func (s *Store) ListActive(ctx context.Context, source string) ([]*Market, error) {
	q := `SELECT condition_id, title, yes_token_id::text, no_token_id::text, source, status,
                 maturity_ts, ltv_override_bps, COALESCE(notes,'')
            FROM markets WHERE status='active'`
	args := []any{}
	if source != "" {
		q += ` AND source=$1`
		args = append(args, source)
	}
	q += ` ORDER BY maturity_ts ASC`
	rows, err := s.db.Query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*Market
	for rows.Next() {
		m := &Market{}
		var ltv *int
		if err := rows.Scan(&m.ConditionID, &m.Title, &m.YesTokenID, &m.NoTokenID,
			&m.Source, &m.Status, &m.MaturityTs, &ltv, &m.Notes); err != nil {
			return nil, err
		}
		m.LtvOverrideBps = ltv
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) Upsert(ctx context.Context, m *Market) error {
	if _, ok := new(big.Int).SetString(m.YesTokenID, 10); !ok {
		return fmt.Errorf("markets: bad yes_token_id %q", m.YesTokenID)
	}
	if _, ok := new(big.Int).SetString(m.NoTokenID, 10); !ok {
		return fmt.Errorf("markets: bad no_token_id %q", m.NoTokenID)
	}
	_, err := s.db.Exec(ctx, `
        INSERT INTO markets (condition_id, title, yes_token_id, no_token_id, source, status,
                             maturity_ts, ltv_override_bps, notes, updated_at)
        VALUES ($1,$2,$3::numeric,$4::numeric,$5,$6,$7,$8,$9, now())
        ON CONFLICT (condition_id) DO UPDATE SET
            title           = EXCLUDED.title,
            yes_token_id    = EXCLUDED.yes_token_id,
            no_token_id     = EXCLUDED.no_token_id,
            source          = EXCLUDED.source,
            status          = EXCLUDED.status,
            maturity_ts     = EXCLUDED.maturity_ts,
            ltv_override_bps= EXCLUDED.ltv_override_bps,
            notes           = EXCLUDED.notes,
            updated_at      = now()`,
		m.ConditionID, m.Title, m.YesTokenID, m.NoTokenID, m.Source, m.Status,
		m.MaturityTs, m.LtvOverrideBps, m.Notes)
	return err
}
