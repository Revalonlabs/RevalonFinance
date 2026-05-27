package lendingpool

import (
	"context"
	"errors"
	"math/big"
	"strings"

	"github.com/ethereum/go-ethereum/common"
)

// SubmissionKind enumerates the user-initiated pool actions whose tx hash
// the API records when the wallet submits, so the reconciler can fast-path
// the receipt without waiting for the block-by-block log scan to catch up.
type SubmissionKind string

const (
	SubmissionDeposit  SubmissionKind = "deposit"
	SubmissionWithdraw SubmissionKind = "withdraw"
)

func (k SubmissionKind) valid() bool {
	switch k {
	case SubmissionDeposit, SubmissionWithdraw:
		return true
	}
	return false
}

// PendingPoolSubmission is a row that the reconciler still needs to backfill
// from `eth_getTransactionReceipt` (i.e. `indexed_at IS NULL`).
type PendingPoolSubmission struct {
	ID            int64
	LenderAddress string
	TxHash        string
	Kind          SubmissionKind
	AmountAtomic  string
}

// RecordSubmission persists a fresh /pool/{deposit,withdraw}-submission. The
// row is idempotent on `tx_hash` so the UI can safely retry on transient
// network failures and we won't double-count.
//
// `amountAtomic` is informational only (kept for support traces). The
// reconciler re-reads the canonical amount from the on-chain receipt before
// touching `lender_positions`.
func (s *Service) RecordSubmission(ctx context.Context, lender string, kind SubmissionKind, txHash, amountAtomic string) error {
	if !common.IsHexAddress(lender) {
		return errors.New("lendingpool: bad lender address")
	}
	if !kind.valid() {
		return errors.New("lendingpool: bad submission kind")
	}
	if txHash == "" {
		return errors.New("lendingpool: empty tx hash")
	}
	addr := strings.ToLower(common.HexToAddress(lender).Hex())
	tx := strings.ToLower(strings.TrimSpace(txHash))

	amount := strings.TrimSpace(amountAtomic)
	if amount == "" {
		amount = "0"
	}
	// Validate it parses as a big.Int — we don't want a malformed string
	// landing in NUMERIC(78,0) and breaking the partial index scan later.
	if _, ok := new(big.Int).SetString(amount, 10); !ok {
		return errors.New("lendingpool: bad amount")
	}

	_, err := s.db.Exec(ctx, `
        INSERT INTO lender_pool_submissions
            (lender_address, tx_hash, kind, amount_atomic)
        VALUES ($1, $2, $3, $4::numeric)
        ON CONFLICT (tx_hash) DO NOTHING`,
		addr, tx, string(kind), amount)
	return err
}

// ListUnindexedSubmissions returns the oldest pending pool submissions, capped
// at `limit` so a backlog can't blow up reconciler tick latency. The reconciler
// will fetch each tx receipt and apply its Deposited / Withdrawn log.
func (s *Service) ListUnindexedSubmissions(ctx context.Context, limit int) ([]PendingPoolSubmission, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := s.db.Query(ctx, `
        SELECT id, lender_address, tx_hash, kind, amount_atomic::text
          FROM lender_pool_submissions
         WHERE indexed_at IS NULL
         ORDER BY submitted_at ASC
         LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []PendingPoolSubmission
	for rows.Next() {
		var (
			p    PendingPoolSubmission
			kind string
		)
		if err := rows.Scan(&p.ID, &p.LenderAddress, &p.TxHash, &kind, &p.AmountAtomic); err != nil {
			return nil, err
		}
		p.Kind = SubmissionKind(kind)
		out = append(out, p)
	}
	return out, rows.Err()
}

// MarkSubmissionIndexed flips `indexed_at` so the row stops appearing in
// `ListUnindexedSubmissions`. Called from the reconciler after the on-chain
// log has been applied to `lender_positions`. Idempotent — re-marking is a
// no-op (the WHERE excludes already-indexed rows).
func (s *Service) MarkSubmissionIndexed(ctx context.Context, id int64) error {
	_, err := s.db.Exec(ctx, `
        UPDATE lender_pool_submissions
           SET indexed_at = now()
         WHERE id = $1
           AND indexed_at IS NULL`, id)
	return err
}
