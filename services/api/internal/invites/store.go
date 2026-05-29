package invites

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/revalon/api/internal/db"
)

// Record is one invite row.
type Record struct {
	ID             string     `json:"id"`
	Email          string     `json:"email"`
	InviteCode     string     `json:"inviteCode"`
	InvitedBy      string     `json:"invitedBy"`
	AllowedAddress string     `json:"allowedAddress,omitempty"`
	Used           bool       `json:"used"`
	UsedByAddress  string     `json:"usedByAddress,omitempty"`
	UsedAt         *time.Time `json:"usedAt,omitempty"`
	ExpiresAt      time.Time  `json:"expiresAt"`
	CreatedAt      time.Time  `json:"createdAt"`

	// Transient (not persisted) — only populated on Create to report email
	// delivery outcome back to the admin UI.
	Emailed    *bool  `json:"emailed,omitempty"`
	EmailError string `json:"emailError,omitempty"`
}

type Store struct {
	db *db.Pool
}

func NewStore(p *db.Pool) *Store { return &Store{db: p} }

func (s *Store) Create(ctx context.Context, r *Record) error {
	_, err := s.db.Exec(ctx, `
        INSERT INTO invites (id, email, invite_code, invited_by, allowed_address, expires_at)
        VALUES ($1, $2, $3, $4, NULLIF($5,''), $6)`,
		r.ID, strings.ToLower(strings.TrimSpace(r.Email)),
		strings.ToUpper(strings.TrimSpace(r.InviteCode)),
		strings.ToLower(strings.TrimSpace(r.InvitedBy)),
		strings.ToLower(strings.TrimSpace(r.AllowedAddress)),
		r.ExpiresAt,
	)
	return err
}

func (s *Store) GetByCode(ctx context.Context, code string) (*Record, error) {
	code = strings.ToUpper(strings.TrimSpace(code))
	var rec Record
	var usedAt *time.Time
	var allowed, usedBy *string
	err := s.db.QueryRow(ctx, `
        SELECT id::text, email, invite_code, invited_by,
               COALESCE(allowed_address,''), used,
               COALESCE(used_by_address,''), used_at, expires_at, created_at
          FROM invites WHERE invite_code = $1`, code,
	).Scan(
		&rec.ID, &rec.Email, &rec.InviteCode, &rec.InvitedBy,
		&allowed, &rec.Used, &usedBy, &usedAt, &rec.ExpiresAt, &rec.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	if allowed != nil {
		rec.AllowedAddress = *allowed
	}
	if usedBy != nil {
		rec.UsedByAddress = *usedBy
	}
	rec.UsedAt = usedAt
	return &rec, nil
}

func (s *Store) ListRedeemedWallets(ctx context.Context) ([]string, error) {
	rows, err := s.db.Query(ctx, `
        SELECT DISTINCT LOWER(used_by_address)
          FROM invites
         WHERE used = TRUE
           AND COALESCE(used_by_address, '') <> ''`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var wallet string
		if err := rows.Scan(&wallet); err != nil {
			return nil, err
		}
		out = append(out, wallet)
	}
	return out, rows.Err()
}

func (s *Store) HasRedeemedInviteForWallet(ctx context.Context, wallet string) (bool, error) {
	wallet = strings.ToLower(strings.TrimSpace(wallet))
	var exists bool
	err := s.db.QueryRow(ctx, `
        SELECT EXISTS(
            SELECT 1 FROM invites
             WHERE used = TRUE AND LOWER(used_by_address) = $1
        )`, wallet).Scan(&exists)
	return exists, err
}

func (s *Store) MarkUsed(ctx context.Context, code, wallet string) error {
	code = strings.ToUpper(strings.TrimSpace(code))
	wallet = strings.ToLower(strings.TrimSpace(wallet))
	tag, err := s.db.Exec(ctx, `
        UPDATE invites SET used = TRUE, used_by_address = $2, used_at = NOW()
         WHERE invite_code = $1 AND used = FALSE`, code, wallet)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return errors.New("invite not found or already used")
	}
	return nil
}

func (s *Store) ListRecent(ctx context.Context, limit int) ([]Record, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(ctx, `
        SELECT id::text, email, invite_code, invited_by,
               COALESCE(allowed_address,''), used,
               COALESCE(used_by_address,''), used_at, expires_at, created_at
          FROM invites ORDER BY created_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Record
	for rows.Next() {
		var rec Record
		var usedAt *time.Time
		var allowed, usedBy string
		if err := rows.Scan(
			&rec.ID, &rec.Email, &rec.InviteCode, &rec.InvitedBy,
			&allowed, &rec.Used, &usedBy, &usedAt, &rec.ExpiresAt, &rec.CreatedAt,
		); err != nil {
			return nil, err
		}
		rec.AllowedAddress = allowed
		rec.UsedByAddress = usedBy
		rec.UsedAt = usedAt
		out = append(out, rec)
	}
	return out, rows.Err()
}
