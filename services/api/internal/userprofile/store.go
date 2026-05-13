// Package userprofile stores optional display names keyed by Privy user id
// (JWT `sub` claim).
package userprofile

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/revalon/api/internal/db"
)

// Store is hand-written pgx access for user_profiles.
type Store struct{ db *db.Pool }

// NewStore returns a Store backed by the shared pool.
func NewStore(p *db.Pool) *Store { return &Store{db: p} }

// GetDisplayName returns the saved display name, if any.
func (s *Store) GetDisplayName(ctx context.Context, privyUserID string) (string, bool, error) {
	privyUserID = strings.TrimSpace(privyUserID)
	if privyUserID == "" {
		return "", false, nil
	}
	var name string
	err := s.db.QueryRow(ctx, `
        SELECT display_name FROM user_profiles WHERE privy_user_id = $1
    `, privyUserID).Scan(&name)
	if err != nil {
		if err == pgx.ErrNoRows {
			return "", false, nil
		}
		return "", false, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return "", false, nil
	}
	return name, true, nil
}

// UpsertDisplayName inserts or replaces the display name for a Privy user.
func (s *Store) UpsertDisplayName(ctx context.Context, privyUserID, displayName string) error {
	privyUserID = strings.TrimSpace(privyUserID)
	if privyUserID == "" {
		return errors.New("userprofile: empty privy user id")
	}
	_, err := s.db.Exec(ctx, `
        INSERT INTO user_profiles (privy_user_id, display_name, updated_at)
        VALUES ($1, $2, now())
        ON CONFLICT (privy_user_id) DO UPDATE
        SET display_name = EXCLUDED.display_name,
            updated_at = now()
    `, privyUserID, displayName)
	return err
}
