// Package loans is the borrower-facing loan store. The reconciler (in
// internal/reconciler) is the only writer for state transitions originating
// from chain events; this package handles open submissions and read APIs.
package loans

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"

	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/pkg/money"
)

// LoanRecord is a fully-hydrated view returned by the API.
type LoanRecord struct {
	LoanID                 string             `json:"loanId"`
	BorrowerAddress        string             `json:"borrowerAddress"`
	State                  string             `json:"state"`
	PrincipalAtomic        string             `json:"principalAtomic"`
	FeeAtomic              string             `json:"feeAtomic"`
	OutstandingDebtAtomic  string             `json:"outstandingDebtAtomic"`
	DebtAtMaturityAtomic   string             `json:"debtAtMaturityAtomic"`
	SettlementAsset        string             `json:"settlementAsset"`
	OpenedAt               int64              `json:"openedAt"`
	MaturityTs             int64              `json:"maturityTs"`
	ClosedAt               *int64             `json:"closedAt,omitempty"`
	CloseReason            *string            `json:"closeReason,omitempty"`
	OpenedTxHash           *string            `json:"openedTxHash,omitempty"`
	ClosedTxHash           *string            `json:"closedTxHash,omitempty"`
	HealthFactor           string             `json:"healthFactor"`
	Collateral             []CollateralLeg    `json:"collateral"`
	CollateralHash         string             `json:"collateralHash"`
	PolicyVersion          uint64             `json:"policyVersion"`
}

type CollateralLeg struct {
	ConditionID       string `json:"conditionId"`
	MarketTitle       string `json:"marketTitle,omitempty"`
	YesTokenID        string `json:"yesTokenId"`
	NoTokenID         string `json:"noTokenId"`
	YesQtyAtomic      string `json:"yesQtyAtomic"`
	NoQtyAtomic       string `json:"noQtyAtomic"`
	FloorPairsAtomic  string `json:"floorPairsAtomic"`
	ResidualAtomic    string `json:"residualAtomic"`
	ResidualSide      string `json:"residualSide,omitempty"`
	Source            string `json:"source"`
}

type Store struct{ db *db.Pool }

func NewStore(p *db.Pool) *Store { return &Store{db: p} }

// RecordOpenSubmission caches the (quoteId, txHash) pair so the reconciler can
// match the LoanOpened event back to its originating quote without depending on
// chain logs alone. Idempotent.
func (s *Store) RecordOpenSubmission(ctx context.Context, quoteID, txHash string) error {
	if quoteID == "" || txHash == "" {
		return errors.New("loans: quote_id and tx_hash required")
	}
	if _, err := s.db.Exec(ctx, `
        INSERT INTO loan_events (loan_id, event_type, block_number, tx_hash, log_index, payload_json)
        VALUES (NULL, 'open_submission', 0, $1, -1, $2)
        ON CONFLICT (tx_hash, log_index) DO NOTHING`,
		strings.ToLower(txHash),
		[]byte(fmt.Sprintf(`{"quote_id":"%s"}`, quoteID)),
	); err != nil {
		return fmt.Errorf("loans: record open: %w", err)
	}
	return nil
}

// ListByBorrower returns all loans for the borrower (newest first).
func (s *Store) ListByBorrower(ctx context.Context, borrower string) ([]*LoanRecord, error) {
	if !common.IsHexAddress(borrower) {
		return nil, errors.New("loans: bad borrower")
	}
	addr := strings.ToLower(common.HexToAddress(borrower).Hex())

	rows, err := s.db.Query(ctx, `
        SELECT loan_id, borrower_address, state,
               principal_atomic::text, fee_atomic::text,
               outstanding_debt_atomic::text, debt_at_maturity_atomic::text,
               settlement_asset, opened_at_unix, maturity_ts, closed_at_unix,
               close_reason, opened_tx_hash, closed_tx_hash,
               COALESCE(health_factor, 0)::text,
               collateral_hash, policy_version
          FROM loans
         WHERE borrower_address = $1
         ORDER BY opened_at_unix DESC`, addr)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []*LoanRecord
	for rows.Next() {
		l := &LoanRecord{}
		if err := rows.Scan(&l.LoanID, &l.BorrowerAddress, &l.State,
			&l.PrincipalAtomic, &l.FeeAtomic, &l.OutstandingDebtAtomic, &l.DebtAtMaturityAtomic,
			&l.SettlementAsset, &l.OpenedAt, &l.MaturityTs, &l.ClosedAt,
			&l.CloseReason, &l.OpenedTxHash, &l.ClosedTxHash, &l.HealthFactor,
			&l.CollateralHash, &l.PolicyVersion); err != nil {
			return nil, err
		}
		legs, err := s.LoadCollateral(ctx, l.LoanID)
		if err != nil {
			return nil, err
		}
		l.Collateral = legs
		out = append(out, l)
	}
	return out, rows.Err()
}

// Get returns a single loan with collateral.
func (s *Store) Get(ctx context.Context, loanID string) (*LoanRecord, error) {
	row := s.db.QueryRow(ctx, `
        SELECT loan_id, borrower_address, state,
               principal_atomic::text, fee_atomic::text,
               outstanding_debt_atomic::text, debt_at_maturity_atomic::text,
               settlement_asset, opened_at_unix, maturity_ts, closed_at_unix,
               close_reason, opened_tx_hash, closed_tx_hash,
               COALESCE(health_factor, 0)::text,
               collateral_hash, policy_version
          FROM loans WHERE loan_id = $1`, strings.ToLower(loanID))
	l := &LoanRecord{}
	if err := row.Scan(&l.LoanID, &l.BorrowerAddress, &l.State,
		&l.PrincipalAtomic, &l.FeeAtomic, &l.OutstandingDebtAtomic, &l.DebtAtMaturityAtomic,
		&l.SettlementAsset, &l.OpenedAt, &l.MaturityTs, &l.ClosedAt,
		&l.CloseReason, &l.OpenedTxHash, &l.ClosedTxHash, &l.HealthFactor,
		&l.CollateralHash, &l.PolicyVersion); err != nil {
		return nil, err
	}
	legs, err := s.LoadCollateral(ctx, l.LoanID)
	if err != nil {
		return nil, err
	}
	l.Collateral = legs
	return l, nil
}

// LoadCollateral returns collateral legs for a loan.
func (s *Store) LoadCollateral(ctx context.Context, loanID string) ([]CollateralLeg, error) {
	rows, err := s.db.Query(ctx, `
        SELECT condition_id, yes_token_id::text, no_token_id::text,
               yes_qty_atomic::text, no_qty_atomic::text,
               floor_pairs_atomic::text, residual_atomic::text,
               COALESCE(residual_side, ''), source
          FROM loan_collateral WHERE loan_id = $1`, strings.ToLower(loanID))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var legs []CollateralLeg
	for rows.Next() {
		var l CollateralLeg
		if err := rows.Scan(&l.ConditionID, &l.YesTokenID, &l.NoTokenID,
			&l.YesQtyAtomic, &l.NoQtyAtomic, &l.FloorPairsAtomic,
			&l.ResidualAtomic, &l.ResidualSide, &l.Source); err != nil {
			return nil, err
		}
		legs = append(legs, l)
	}
	return legs, rows.Err()
}

// RepayPreview drives /loans/:id/repay-preview.
type RepayPreview struct {
	LoanID                  string `json:"loanId"`
	OutstandingDebtAtomic   string `json:"outstandingDebtAtomic"`
	OpsFeeAtomic            string `json:"opsFeeAtomic"`
	TotalRepayAtomic        string `json:"totalRepayAtomic"`
	BorrowerBalanceAtomic   string `json:"borrowerBalanceAtomic"`
	RequiredAllowanceAtomic string `json:"requiredAllowanceAtomic"`
	SettlementAsset         string `json:"settlementAsset"`
}

func (s *Store) BuildRepayPreview(ctx context.Context, loan *LoanRecord, balanceAtomic string) (*RepayPreview, error) {
	out := &RepayPreview{
		LoanID:                  loan.LoanID,
		OutstandingDebtAtomic:   loan.OutstandingDebtAtomic,
		OpsFeeAtomic:            money.Zero().AtomicString(),
		TotalRepayAtomic:        loan.OutstandingDebtAtomic,
		BorrowerBalanceAtomic:   balanceAtomic,
		RequiredAllowanceAtomic: loan.OutstandingDebtAtomic,
		SettlementAsset:         loan.SettlementAsset,
	}
	return out, nil
}

// RecordRepaySubmission ditto for repayment.
func (s *Store) RecordRepaySubmission(ctx context.Context, loanID, txHash string) error {
	if _, err := s.db.Exec(ctx, `
        INSERT INTO loan_events (loan_id, event_type, block_number, tx_hash, log_index, payload_json)
        VALUES ($1, 'repay_submission', 0, $2, -1, $3)
        ON CONFLICT (tx_hash, log_index) DO NOTHING`,
		strings.ToLower(loanID), strings.ToLower(txHash),
		[]byte(`{}`)); err != nil {
		return err
	}
	return nil
}

// EventPayload is the canonical loan_events row body.
type EventPayload map[string]any

// AppendEvent inserts an event row idempotently.
func (s *Store) AppendEvent(ctx context.Context, loanID, eventType string, blockNum uint64, txHash string, logIndex int, payload EventPayload) error {
	body, _ := json.Marshal(payload)
	_, err := s.db.Exec(ctx, `
        INSERT INTO loan_events (loan_id, event_type, block_number, tx_hash, log_index, payload_json)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (tx_hash, log_index) DO NOTHING`,
		nullIfEmpty(loanID), eventType, int64(blockNum), strings.ToLower(txHash), logIndex, body)
	return err
}

// SetLastEventBlock records the highest block we've ingested for a contract.
func (s *Store) SetLastEventBlock(ctx context.Context, contract string, block uint64) error {
	_, err := s.db.Exec(ctx, `
        INSERT INTO reconciler_state (contract_name, last_processed_block)
        VALUES ($1, $2)
        ON CONFLICT (contract_name) DO UPDATE SET
            last_processed_block = GREATEST(reconciler_state.last_processed_block, EXCLUDED.last_processed_block),
            last_run_at = now()`, contract, int64(block))
	return err
}

// LastEventBlock returns the last_processed_block for a contract, or `def` if never set.
func (s *Store) LastEventBlock(ctx context.Context, contract string, def uint64) (uint64, error) {
	var n int64
	err := s.db.QueryRow(ctx, `SELECT last_processed_block FROM reconciler_state WHERE contract_name=$1`, contract).Scan(&n)
	if err != nil {
		if db.IsNoRows(err) {
			return def, nil
		}
		return 0, err
	}
	return uint64(n), nil
}

// UpsertLoan creates or updates a loan record (used by reconciler on LoanOpened).
func (s *Store) UpsertLoan(ctx context.Context, l *LoanRecord) error {
	_, err := s.db.Exec(ctx, `
        INSERT INTO loans (
            loan_id, quote_id, borrower_address, state, settlement_asset,
            principal_atomic, fee_atomic, debt_at_maturity_atomic, outstanding_debt_atomic,
            collateral_hash, policy_version, opened_at_unix, maturity_ts,
            opened_tx_hash, health_factor, last_event_block
        ) VALUES (
            $1, NULL, $2, $3, $4,
            $5::numeric, $6::numeric, $7::numeric, $8::numeric,
            $9, $10, $11, $12, $13, $14, $15
        ) ON CONFLICT (loan_id) DO UPDATE SET
            state                   = EXCLUDED.state,
            outstanding_debt_atomic = EXCLUDED.outstanding_debt_atomic,
            health_factor           = EXCLUDED.health_factor,
            last_event_block        = GREATEST(loans.last_event_block, EXCLUDED.last_event_block),
            updated_at              = now()`,
		strings.ToLower(l.LoanID), strings.ToLower(l.BorrowerAddress), l.State, l.SettlementAsset,
		l.PrincipalAtomic, l.FeeAtomic, l.DebtAtMaturityAtomic, l.OutstandingDebtAtomic,
		l.CollateralHash, l.PolicyVersion, l.OpenedAt, l.MaturityTs,
		nullIfEmptyPtr(l.OpenedTxHash), l.HealthFactor, time.Now().Unix(),
	)
	return err
}

// MarkRepaid transitions a loan to closed_repaid.
func (s *Store) MarkRepaid(ctx context.Context, loanID, txHash string, blockNum uint64) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans
           SET state='closed_repaid',
               outstanding_debt_atomic=0,
               closed_at_unix=$2,
               closed_tx_hash=$3,
               close_reason='repaid',
               last_event_block=GREATEST(COALESCE(last_event_block,0), $4),
               updated_at=now()
         WHERE loan_id=$1`, strings.ToLower(loanID), time.Now().Unix(), strings.ToLower(txHash), int64(blockNum))
	return err
}

// MarkLiquidated transitions a loan to closed_liquidated.
func (s *Store) MarkLiquidated(ctx context.Context, loanID, txHash string, blockNum uint64) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans
           SET state='closed_liquidated',
               outstanding_debt_atomic=0,
               closed_at_unix=$2,
               closed_tx_hash=$3,
               close_reason='liquidated',
               last_event_block=GREATEST(COALESCE(last_event_block,0), $4),
               updated_at=now()
         WHERE loan_id=$1`, strings.ToLower(loanID), time.Now().Unix(), strings.ToLower(txHash), int64(blockNum))
	return err
}

// MarkLiquidationPlanned moves an active loan to liquidation_planned.
func (s *Store) MarkLiquidationPlanned(ctx context.Context, loanID string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans SET state='liquidation_planned', updated_at=now()
          WHERE loan_id=$1 AND state IN ('active','pending')`, strings.ToLower(loanID))
	return err
}

// UpsertCollateral inserts collateral legs for a loan.
func (s *Store) UpsertCollateral(ctx context.Context, loanID string, legs []CollateralLeg) error {
	for _, l := range legs {
		if _, err := s.db.Exec(ctx, `
            INSERT INTO loan_collateral
                (loan_id, condition_id, yes_token_id, no_token_id,
                 yes_qty_atomic, no_qty_atomic, floor_pairs_atomic, residual_atomic, residual_side, source)
            VALUES ($1,$2,$3::numeric,$4::numeric,$5::numeric,$6::numeric,$7::numeric,$8::numeric,$9,$10)
            ON CONFLICT (loan_id, condition_id) DO UPDATE SET
                yes_qty_atomic    = EXCLUDED.yes_qty_atomic,
                no_qty_atomic     = EXCLUDED.no_qty_atomic,
                floor_pairs_atomic= EXCLUDED.floor_pairs_atomic,
                residual_atomic   = EXCLUDED.residual_atomic,
                residual_side     = EXCLUDED.residual_side`,
			strings.ToLower(loanID), l.ConditionID, l.YesTokenID, l.NoTokenID,
			l.YesQtyAtomic, l.NoQtyAtomic, l.FloorPairsAtomic, l.ResidualAtomic,
			l.ResidualSide, l.Source); err != nil {
			return err
		}
	}
	return nil
}

func nullIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}
func nullIfEmptyPtr(s *string) any {
	if s == nil || *s == "" {
		return nil
	}
	return *s
}
