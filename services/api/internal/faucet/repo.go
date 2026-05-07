package faucet

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/revalon/api/internal/db"
)

// Repo is the pgx-backed persistence layer for faucet claims + audit events.
type Repo struct{ db *db.Pool }

func NewRepo(p *db.Pool) *Repo { return &Repo{db: p} }

// ClaimRow is the materialised view of one claim returned to the API.
type ClaimRow struct {
	ID            int64
	WalletAddress string
	IPAddress     string
	PusdAtomic    string
	UsdcAtomic    string
	PolWei        string
	MarketsMinted []string
	TxHashes      []string
	Success       bool
	ErrorMessage  string
	ClaimedAt     time.Time
}

// LastByWallet returns the most recent claim for `addr` (lower-cased) or nil if
// none. Used both by the cooldown check (defence-in-depth alongside Redis) and
// by the public status endpoint.
func (r *Repo) LastByWallet(ctx context.Context, addr string) (*ClaimRow, error) {
	row := r.db.QueryRow(ctx, `
		SELECT id, wallet_address, COALESCE(ip_address,''),
		       pusd_atomic::text, usdc_atomic::text, pol_wei::text,
		       markets_minted, tx_hashes, success, COALESCE(error_message,''), claimed_at
		  FROM faucet_claims
		 WHERE lower(wallet_address) = lower($1) AND success = TRUE
		 ORDER BY claimed_at DESC LIMIT 1`, addr)
	c := &ClaimRow{}
	var marketsRaw, txRaw []byte
	if err := row.Scan(&c.ID, &c.WalletAddress, &c.IPAddress,
		&c.PusdAtomic, &c.UsdcAtomic, &c.PolWei,
		&marketsRaw, &txRaw, &c.Success, &c.ErrorMessage, &c.ClaimedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	_ = json.Unmarshal(marketsRaw, &c.MarketsMinted)
	_ = json.Unmarshal(txRaw, &c.TxHashes)
	return c, nil
}

// InsertParams collects the fields the service writes after a successful claim.
type InsertParams struct {
	Wallet        string
	IP            string
	PusdAtomic    string
	UsdcAtomic    string
	PolWei        string
	MarketsMinted []string
	TxHashes      []string
	Success       bool
	ErrorMessage  string
}

// Insert appends a claim row + matching audit_event in a single transaction so
// the two are never out of sync. The audit row has type='faucet_claimed'.
func (r *Repo) Insert(ctx context.Context, p InsertParams) (int64, error) {
	tx, err := r.db.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	mkts, _ := json.Marshal(p.MarketsMinted)
	txs, _ := json.Marshal(p.TxHashes)
	if mkts == nil {
		mkts = []byte(`[]`)
	}
	if txs == nil {
		txs = []byte(`[]`)
	}

	var id int64
	if err := tx.QueryRow(ctx, `
		INSERT INTO faucet_claims
		    (wallet_address, ip_address, pusd_atomic, usdc_atomic, pol_wei,
		     markets_minted, tx_hashes, success, error_message)
		VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, NULLIF($9,''))
		RETURNING id`,
		strings.ToLower(p.Wallet), p.IP, p.PusdAtomic, p.UsdcAtomic, p.PolWei,
		string(mkts), string(txs), p.Success, p.ErrorMessage,
	).Scan(&id); err != nil {
		return 0, err
	}

	auditPayload, _ := json.Marshal(map[string]any{
		"wallet":        strings.ToLower(p.Wallet),
		"pusd_atomic":   p.PusdAtomic,
		"usdc_atomic":   p.UsdcAtomic,
		"pol_wei":       p.PolWei,
		"markets_count": len(p.MarketsMinted),
		"success":       p.Success,
	})
	if _, err := tx.Exec(ctx, `
		INSERT INTO audit_events (type, actor, payload_json)
		VALUES ('faucet_claimed', $1, $2::jsonb)`,
		strings.ToLower(p.Wallet), string(auditPayload),
	); err != nil {
		return 0, err
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return id, nil
}

// CountAllSuccessful returns the lifetime number of successful claims —
// surfaced on the admin dashboard + investor metrics.
func (r *Repo) CountAllSuccessful(ctx context.Context) (int64, error) {
	var n int64
	if err := r.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM faucet_claims WHERE success = TRUE`).Scan(&n); err != nil {
		return 0, err
	}
	return n, nil
}

// CountUniqueWallets returns the number of distinct wallets that have ever
// successfully claimed — proxy for "unique testnet users".
func (r *Repo) CountUniqueWallets(ctx context.Context) (int64, error) {
	var n int64
	if err := r.db.QueryRow(ctx,
		`SELECT COUNT(DISTINCT lower(wallet_address)) FROM faucet_claims WHERE success = TRUE`,
	).Scan(&n); err != nil {
		return 0, err
	}
	return n, nil
}
