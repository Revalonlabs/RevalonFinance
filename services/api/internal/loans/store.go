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
//
// State machine (mirrors RelayLoanManager.LoanState plus a UI-friendly
// `closed_bad_debt` alias for `closed_liquidated && badDebt`):
//
//	pending → active → overdue → liquidation_pending
//	                            → closed_liquidated | closed_bad_debt
//	                  → closed_repaid (anywhere from active|overdue)
type LoanRecord struct {
	LoanID                string          `json:"loanId"`
	BorrowerAddress       string          `json:"borrowerAddress"`
	State                 string          `json:"state"`
	PrincipalAtomic       string          `json:"principalAtomic"`
	FeeAtomic             string          `json:"feeAtomic"`
	OutstandingDebtAtomic string          `json:"outstandingDebtAtomic"`
	DebtAtMaturityAtomic  string          `json:"debtAtMaturityAtomic"`
	SettlementAsset       string          `json:"settlementAsset"`
	OpenedAt              int64           `json:"openedAt"`
	MaturityTs            int64           `json:"maturityTs"`
	ClosedAt              *int64          `json:"closedAt,omitempty"`
	CloseReason           *string         `json:"closeReason,omitempty"`
	OpenedTxHash          *string         `json:"openedTxHash,omitempty"`
	ClosedTxHash          *string         `json:"closedTxHash,omitempty"`
	HealthFactor          string          `json:"healthFactor"`
	Collateral            []CollateralLeg `json:"collateral"`
	CollateralHash        string          `json:"collateralHash"`
	PolicyVersion         uint64          `json:"policyVersion"`

	// Grace + liquidation accounting (populated post-maturity).
	GracePeriodEndsAt      *int64  `json:"gracePeriodEndsAt,omitempty"`
	GracePeriodSeconds     int     `json:"gracePeriodSeconds,omitempty"`
	BadDebt                bool    `json:"badDebt,omitempty"`
	RecoveredUsdcAtomic    *string `json:"recoveredUsdcAtomic,omitempty"`
	OpsFeeAtomic           *string `json:"opsFeeAtomic,omitempty"`
	SurplusReturnedAtomic  *string `json:"surplusReturnedAtomic,omitempty"`
	LenderHaircutAtomic    *string `json:"lenderHaircutAtomic,omitempty"`
	ReserveDrawnAtomic     *string `json:"reserveDrawnAtomic,omitempty"`
}

// PendingLoanOpen is an openLoan tx we have recorded before the reconciler
// materialises the on-chain LoanOpened row (or if indexing is still catching up).
type PendingLoanOpen struct {
	QuoteID              string `json:"quoteId"`
	TxHash               string `json:"txHash"`
	PrincipalAtomic      string `json:"principalAtomic"`
	DebtAtMaturityAtomic string `json:"debtAtMaturityAtomic"`
	MaturityTs           int64  `json:"maturityTs"`
	SubmittedAtUnix      int64  `json:"submittedAtUnix"`
}

type CollateralLeg struct {
	ConditionID      string `json:"conditionId"`
	MarketTitle      string `json:"marketTitle,omitempty"`
	YesTokenID       string `json:"yesTokenId"`
	NoTokenID        string `json:"noTokenId"`
	YesQtyAtomic     string `json:"yesQtyAtomic"`
	NoQtyAtomic      string `json:"noQtyAtomic"`
	FloorPairsAtomic string `json:"floorPairsAtomic"`
	ResidualAtomic   string `json:"residualAtomic"`
	ResidualSide     string `json:"residualSide,omitempty"`
	Source           string `json:"source"`
}

type Store struct{ db *db.Pool }

func NewStore(p *db.Pool) *Store { return &Store{db: p} }

// loanColumns is the canonical projection for LoanRecord — kept in one place
// so every read path (Get, ListByBorrower, ListActiveForKeeper, …) stays in
// lock-step with the migration schema.
const loanColumns = `
    loan_id, borrower_address, state,
    principal_atomic::text, fee_atomic::text,
    outstanding_debt_atomic::text, debt_at_maturity_atomic::text,
    settlement_asset, opened_at_unix, maturity_ts, closed_at_unix,
    close_reason, opened_tx_hash, closed_tx_hash,
    COALESCE(health_factor, 0)::text,
    collateral_hash, policy_version,
    grace_period_ends_at_unix, grace_period_seconds, bad_debt,
    recovered_usdc_atomic::text, ops_fee_atomic::text,
    surplus_returned_atomic::text, lender_haircut_atomic::text,
    reserve_drawn_atomic::text`

// scanLoan scans a single row into a LoanRecord according to loanColumns.
type rowScanner interface{ Scan(dst ...any) error }

func scanLoan(row rowScanner) (*LoanRecord, error) {
	l := &LoanRecord{}
	var recoveredUSDC, opsFee, surplus, haircut, reserveDrawn *string
	var graceEnds *int64
	var graceSeconds *int
	var badDebt *bool
	if err := row.Scan(
		&l.LoanID, &l.BorrowerAddress, &l.State,
		&l.PrincipalAtomic, &l.FeeAtomic, &l.OutstandingDebtAtomic, &l.DebtAtMaturityAtomic,
		&l.SettlementAsset, &l.OpenedAt, &l.MaturityTs, &l.ClosedAt,
		&l.CloseReason, &l.OpenedTxHash, &l.ClosedTxHash, &l.HealthFactor,
		&l.CollateralHash, &l.PolicyVersion,
		&graceEnds, &graceSeconds, &badDebt,
		&recoveredUSDC, &opsFee, &surplus, &haircut, &reserveDrawn,
	); err != nil {
		return nil, err
	}
	if graceEnds != nil {
		l.GracePeriodEndsAt = graceEnds
	}
	if graceSeconds != nil {
		l.GracePeriodSeconds = *graceSeconds
	}
	if badDebt != nil {
		l.BadDebt = *badDebt
	}
	l.RecoveredUsdcAtomic = recoveredUSDC
	l.OpsFeeAtomic = opsFee
	l.SurplusReturnedAtomic = surplus
	l.LenderHaircutAtomic = haircut
	l.ReserveDrawnAtomic = reserveDrawn
	return l, nil
}

// RecordOpenSubmission caches the (quoteId, txHash) pair so the reconciler can
// match the LoanOpened event back to its originating quote without depending on
// chain logs alone. Idempotent.
func (s *Store) RecordOpenSubmission(ctx context.Context, quoteID, txHash string) error {
	if quoteID == "" || txHash == "" {
		return errors.New("loans: quote_id and tx_hash required")
	}
	payload, err := json.Marshal(map[string]string{"quote_id": quoteID})
	if err != nil {
		return fmt.Errorf("loans: record open payload: %w", err)
	}
	if _, err := s.db.Exec(ctx, `
        INSERT INTO loan_events (loan_id, event_type, block_number, tx_hash, log_index, payload_json)
        VALUES (NULL, 'open_submission', 0, $1, -1, $2)
        ON CONFLICT (tx_hash, log_index) DO NOTHING`,
		strings.ToLower(txHash),
		payload,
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
        SELECT `+loanColumns+`
          FROM loans
         WHERE borrower_address = $1
         ORDER BY opened_at_unix DESC`, addr)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]*LoanRecord, 0, 16)
	for rows.Next() {
		l, err := scanLoan(rows)
		if err != nil {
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

// ListPendingOpenSubmissions returns open_submission rows for this borrower that
// are not yet linked to a loans row by opened_tx_hash (chain still confirming or
// reconciler still catching up).
func (s *Store) ListPendingOpenSubmissions(ctx context.Context, borrower string) ([]PendingLoanOpen, error) {
	if !common.IsHexAddress(borrower) {
		return nil, errors.New("loans: bad borrower")
	}
	addr := strings.ToLower(common.HexToAddress(borrower).Hex())
	rows, err := s.db.Query(ctx, `
        SELECT q.quote_id::text, le.tx_hash,
               q.principal_atomic::text, q.debt_at_maturity::text, q.maturity_ts,
               FLOOR(EXTRACT(EPOCH FROM le.observed_at))::bigint
          FROM loan_events le
          JOIN quotes q ON q.quote_id = (le.payload_json->>'quote_id')::uuid
         WHERE le.event_type = 'open_submission'
           AND le.log_index = -1
           AND LOWER(q.borrower) = $1
           AND NOT EXISTS (
                 SELECT 1 FROM loans lo
                  WHERE lo.opened_tx_hash IS NOT NULL
                    AND LOWER(lo.opened_tx_hash) = LOWER(le.tx_hash)
               )
         ORDER BY le.observed_at DESC
         LIMIT 20`, addr)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]PendingLoanOpen, 0, 4)
	for rows.Next() {
		var p PendingLoanOpen
		if err := rows.Scan(&p.QuoteID, &p.TxHash, &p.PrincipalAtomic, &p.DebtAtMaturityAtomic,
			&p.MaturityTs, &p.SubmittedAtUnix); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) Get(ctx context.Context, loanID string) (*LoanRecord, error) {
	row := s.db.QueryRow(ctx, `
        SELECT `+loanColumns+`
          FROM loans WHERE loan_id = $1`, strings.ToLower(loanID))
	l, err := scanLoan(row)
	if err != nil {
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
//
// It exposes everything the frontend needs to render the RepayLoanModal:
//   - the exact USDC amount that must be repaid (= outstandingDebt)
//   - the borrower's on-chain USDC balance & current Vault allowance
//   - grace-window flags so the UI can show a countdown (or a hard "too late"
//     banner once the loan has progressed past `overdue`)
//   - whether repay is actually allowed in the loan's current on-chain state
//     (Active or Overdue only — see RelayLoanManager.repayFullAndClose).
type RepayPreview struct {
	LoanID string `json:"loanId"`
	// BorrowerAddress is the lowercase EOA that opened the loan. The
	// frontend MUST sign repayFullAndClose from this exact address — the
	// LoanManager enforces `l.borrower == msg.sender` (see
	// RelayLoanManager.sol:381). We expose it here so the repay modal can
	// switch the active wagmi wallet to the right Privy-linked wallet
	// (MetaMask, embedded, or otherwise) before broadcasting.
	BorrowerAddress         string  `json:"borrowerAddress"`
	LoanState               string  `json:"loanState"`
	OutstandingDebtAtomic   string  `json:"outstandingDebtAtomic"`
	OpsFeeAtomic            string  `json:"opsFeeAtomic"`
	TotalRepayAtomic        string  `json:"totalRepayAtomic"`
	BorrowerBalanceAtomic   string  `json:"borrowerBalanceAtomic"`
	BorrowerAllowanceAtomic string  `json:"borrowerAllowanceAtomic"`
	RequiredAllowanceAtomic string  `json:"requiredAllowanceAtomic"`
	NeedsApproval           bool    `json:"needsApproval"`
	HasSufficientBalance    bool    `json:"hasSufficientBalance"`
	SettlementAsset         string  `json:"settlementAsset"`
	VaultAddress            string  `json:"vaultAddress"`
	LoanManagerAddress      string  `json:"loanManagerAddress"`
	Repayable               bool    `json:"repayable"`
	BlockedReason           string  `json:"blockedReason,omitempty"`
	InGracePeriod           bool    `json:"inGracePeriod"`
	GracePeriodEndsAt       *int64  `json:"gracePeriodEndsAt,omitempty"`
	SecondsToGraceEnd       *int64  `json:"secondsToGraceEnd,omitempty"`
	MaturityTs              int64   `json:"maturityTs"`
	NowUnix                 int64   `json:"nowUnix"`
}

// RepayContext bundles chain-derived state needed by BuildRepayPreview. The
// HTTP layer fetches these via internal/contracts.Client; we keep the store
// pure by accepting strings so it stays unit-testable without a chain dial.
type RepayContext struct {
	BalanceAtomic      string
	AllowanceAtomic    string
	VaultAddress       string
	LoanManagerAddress string
}

func (s *Store) BuildRepayPreview(ctx context.Context, loan *LoanRecord, rc RepayContext) (*RepayPreview, error) {
	now := time.Now().Unix()
	balance, err := money.FromAtomicString(zeroIfEmpty(rc.BalanceAtomic))
	if err != nil {
		return nil, fmt.Errorf("repay preview: bad balance: %w", err)
	}
	allowance, err := money.FromAtomicString(zeroIfEmpty(rc.AllowanceAtomic))
	if err != nil {
		return nil, fmt.Errorf("repay preview: bad allowance: %w", err)
	}
	owed, err := money.FromAtomicString(zeroIfEmpty(loan.OutstandingDebtAtomic))
	if err != nil {
		return nil, fmt.Errorf("repay preview: bad outstanding: %w", err)
	}

	out := &RepayPreview{
		LoanID:                  loan.LoanID,
		BorrowerAddress:         strings.ToLower(strings.TrimSpace(loan.BorrowerAddress)),
		LoanState:               loan.State,
		OutstandingDebtAtomic:   owed.AtomicString(),
		OpsFeeAtomic:            money.Zero().AtomicString(),
		TotalRepayAtomic:        owed.AtomicString(),
		BorrowerBalanceAtomic:   balance.AtomicString(),
		BorrowerAllowanceAtomic: allowance.AtomicString(),
		RequiredAllowanceAtomic: owed.AtomicString(),
		SettlementAsset:         loan.SettlementAsset,
		VaultAddress:            strings.ToLower(rc.VaultAddress),
		LoanManagerAddress:      strings.ToLower(rc.LoanManagerAddress),
		MaturityTs:              loan.MaturityTs,
		NowUnix:                 now,
		HasSufficientBalance:    balance.Cmp(owed) >= 0,
		NeedsApproval:           allowance.Cmp(owed) < 0,
	}

	// Grace-period flags drive the UI countdown.
	if loan.GracePeriodEndsAt != nil && *loan.GracePeriodEndsAt > 0 {
		out.GracePeriodEndsAt = loan.GracePeriodEndsAt
		secs := *loan.GracePeriodEndsAt - now
		out.SecondsToGraceEnd = &secs
		out.InGracePeriod = secs > 0
	} else if loan.State == "active" && loan.GracePeriodSeconds > 0 {
		// Pre-overdue: surface a *predicted* grace window so the UI can show
		// "you'll have ~48h after maturity" without waiting for markOverdue.
		predicted := loan.MaturityTs + int64(loan.GracePeriodSeconds)
		out.GracePeriodEndsAt = &predicted
		secs := predicted - now
		out.SecondsToGraceEnd = &secs
	}

	// Repayable iff state is Active or Overdue per RelayLoanManager.
	switch loan.State {
	case "active", "overdue":
		out.Repayable = true
	case "pending":
		out.BlockedReason = "loan still confirming on chain"
	case "liquidation_pending", "liquidation_planned":
		out.BlockedReason = "grace period expired — liquidation is pending"
	case "closed_repaid":
		out.BlockedReason = "loan already repaid"
	case "closed_liquidated", "closed_bad_debt":
		out.BlockedReason = "loan already liquidated"
	default:
		out.BlockedReason = "loan is not repayable in state " + loan.State
	}
	return out, nil
}

func zeroIfEmpty(s string) string {
	if s == "" {
		return "0"
	}
	return s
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

// AppendEvent inserts an event row idempotently. Use TryAppendEvent instead
// when the caller also needs to mutate denormalised state — that variant
// returns whether the row was newly inserted, so additive side-effects (e.g.
// lender_positions += deposit) only fire once even if the same chain log
// reaches the dispatcher twice (slow scan + receipt backfill).
func (s *Store) AppendEvent(ctx context.Context, loanID, eventType string, blockNum uint64, txHash string, logIndex int, payload EventPayload) error {
	_, err := s.TryAppendEvent(ctx, loanID, eventType, blockNum, txHash, logIndex, payload)
	return err
}

// TryAppendEvent is the rows-affected-aware variant of AppendEvent. Returns
// inserted=true when the row is freshly written, inserted=false when the
// ON CONFLICT path swallowed the insert (already indexed). Callers that
// mutate non-idempotent denormalised state (e.g. ApplyDeposit on
// lender_positions) MUST gate their mutation on inserted==true.
func (s *Store) TryAppendEvent(ctx context.Context, loanID, eventType string, blockNum uint64, txHash string, logIndex int, payload EventPayload) (bool, error) {
	body, _ := json.Marshal(payload)
	tag, err := s.db.Exec(ctx, `
        INSERT INTO loan_events (loan_id, event_type, block_number, tx_hash, log_index, payload_json)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (tx_hash, log_index) DO NOTHING`,
		nullIfEmpty(loanID), eventType, int64(blockNum), strings.ToLower(txHash), logIndex, body)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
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

// HasReconcilerState reports whether we have ever advanced the cursor for a contract.
func (s *Store) HasReconcilerState(ctx context.Context, contract string) (bool, error) {
	var exists bool
	err := s.db.QueryRow(ctx,
		`SELECT EXISTS(SELECT 1 FROM reconciler_state WHERE contract_name=$1)`,
		contract).Scan(&exists)
	return exists, err
}

// ListUnindexedOpenSubmissionTxHashes returns openLoan txs with no matching loans row yet.
func (s *Store) ListUnindexedOpenSubmissionTxHashes(ctx context.Context) ([]string, error) {
	rows, err := s.db.Query(ctx, `
        SELECT LOWER(le.tx_hash)
          FROM loan_events le
         WHERE le.event_type = 'open_submission'
           AND le.log_index = -1
           AND NOT EXISTS (
                 SELECT 1 FROM loans lo
                  WHERE lo.opened_tx_hash IS NOT NULL
                    AND LOWER(lo.opened_tx_hash) = LOWER(le.tx_hash)
               )
         GROUP BY LOWER(le.tx_hash)
         ORDER BY MIN(le.observed_at) ASC
         LIMIT 50`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var h string
		if err := rows.Scan(&h); err != nil {
			return nil, err
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

// PendingRepaySubmission represents a repay tx the API recorded but the
// reconciler has not yet ingested the matching LoanRepaid event for. The
// reconciler backfill loop uses these to pull receipts directly when the
// main log-scan cursor is many blocks behind head (e.g. after a long API
// downtime on a free-tier RPC).
type PendingRepaySubmission struct {
	LoanID string
	TxHash string
}

// ListUnindexedRepaySubmissions returns (loanId, txHash) pairs for every
// repay_submission audit row whose loan has not yet been marked
// closed_repaid. Used by the reconciler to fast-path stuck repays without
// waiting for the slow block-by-block log scan to catch up.
//
// Filter rules:
//   - event_type = 'repay_submission' (audit rows the API writes on POST)
//   - tx_hash is a real on-chain hash (not the placeholder 0xpending_repay…)
//   - loan exists and is NOT yet in a terminal closed state
//   - returns oldest submission per loan (one row per stuck loan)
func (s *Store) ListUnindexedRepaySubmissions(ctx context.Context) ([]PendingRepaySubmission, error) {
	rows, err := s.db.Query(ctx, `
        SELECT DISTINCT ON (le.loan_id)
               LOWER(le.loan_id)  AS loan_id,
               LOWER(le.tx_hash)  AS tx_hash
          FROM loan_events le
          JOIN loans lo ON lo.loan_id = le.loan_id
         WHERE le.event_type = 'repay_submission'
           AND le.tx_hash NOT LIKE '0xpending_repay%'
           AND lo.state NOT IN ('closed_repaid', 'closed_liquidated', 'closed_bad_debt')
         ORDER BY le.loan_id, le.observed_at ASC
         LIMIT 100`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PendingRepaySubmission
	for rows.Next() {
		var p PendingRepaySubmission
		if err := rows.Scan(&p.LoanID, &p.TxHash); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// MinOpenSubmissionBlock returns the lowest block number we know for an open_submission, if any.
func (s *Store) MinOpenSubmissionBlock(ctx context.Context) (uint64, error) {
	var n *int64
	err := s.db.QueryRow(ctx, `
        SELECT MIN(block_number)
          FROM loan_events
         WHERE event_type = 'open_submission' AND block_number > 0`).Scan(&n)
	if err != nil || n == nil {
		return 0, err
	}
	return uint64(*n), nil
}

// RecordOriginationFeeDeferred stores the fee split obligation at LoanOpened.
// On-chain collection happens at repay via RelayLendingPool.accrueYield (60/30/10).
func (s *Store) RecordOriginationFeeDeferred(ctx context.Context, loanID string, feeAtomic string) error {
	fee, err := money.FromAtomicString(feeAtomic)
	if err != nil {
		return err
	}
	if fee.IsZero() {
		return nil
	}
	lender := fee.MulBps(6000)
	treasury := fee.MulBps(3000)
	reserve := fee.Sub(lender).Sub(treasury)
	_, err = s.db.Exec(ctx, `
        INSERT INTO loan_fee_ledger
            (loan_id, fee_atomic, lender_share_atomic, treasury_share_atomic, reserve_share_atomic, status)
        VALUES ($1, $2::numeric, $3::numeric, $4::numeric, $5::numeric, 'deferred')
        ON CONFLICT (loan_id) DO UPDATE SET
            fee_atomic = EXCLUDED.fee_atomic,
            lender_share_atomic = EXCLUDED.lender_share_atomic,
            treasury_share_atomic = EXCLUDED.treasury_share_atomic,
            reserve_share_atomic = EXCLUDED.reserve_share_atomic`,
		strings.ToLower(loanID),
		fee.AtomicString(),
		lender.AtomicString(),
		treasury.AtomicString(),
		reserve.AtomicString(),
	)
	return err
}

// ListLoansMissingCollateral returns active loans with no loan_collateral rows.
func (s *Store) ListLoansMissingCollateral(ctx context.Context, limit int) ([]string, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := s.db.Query(ctx, `
        SELECT l.loan_id
          FROM loans l
         WHERE l.state IN ('active', 'overdue', 'liquidation_planned', 'liquidation_pending')
           AND NOT EXISTS (SELECT 1 FROM loan_collateral c WHERE c.loan_id = l.loan_id)
         ORDER BY l.opened_at_unix DESC
         LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// UpdateCollateralHash sets collateral_hash when it was empty at index time.
func (s *Store) UpdateCollateralHash(ctx context.Context, loanID, hash string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans SET collateral_hash = $2, updated_at = now()
         WHERE loan_id = $1 AND (collateral_hash = '' OR collateral_hash = $3)`,
		strings.ToLower(loanID), hash, "0x0000000000000000000000000000000000000000000000000000000000000000")
	return err
}

// QuoteIDForOpenedTx finds the consumed quote for an openLoan tx hash.
func (s *Store) QuoteIDForOpenedTx(ctx context.Context, txHash string) (string, error) {
	var id string
	err := s.db.QueryRow(ctx, `
        SELECT quote_id::text FROM quotes
         WHERE LOWER(consumed_tx_hash) = LOWER($1)
         LIMIT 1`, txHash).Scan(&id)
	return id, err
}

// MarkOriginationFeeCollected flips fee ledger when LoanRepaid is indexed.
func (s *Store) MarkOriginationFeeCollected(ctx context.Context, loanID, txHash string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loan_fee_ledger
           SET status = 'collected',
               collected_tx_hash = $2,
               collected_at = now()
         WHERE loan_id = $1 AND status = 'deferred'`,
		strings.ToLower(loanID), strings.ToLower(txHash))
	return err
}

// UpsertLoan creates or updates a loan record (used by reconciler on LoanOpened).
func (s *Store) UpsertLoan(ctx context.Context, l *LoanRecord, eventBlock int64, quoteID string) error {
	var qid any
	if quoteID != "" {
		qid = quoteID
	}
	_, err := s.db.Exec(ctx, `
        INSERT INTO loans (
            loan_id, quote_id, borrower_address, state, settlement_asset,
            principal_atomic, fee_atomic, debt_at_maturity_atomic, outstanding_debt_atomic,
            collateral_hash, policy_version, opened_at_unix, maturity_ts,
            opened_tx_hash, health_factor, last_event_block
        ) VALUES (
            $1, $2, $3, $4, $5,
            $6::numeric, $7::numeric, $8::numeric, $9::numeric,
            $10, $11, $12, $13, $14, $15, $16
        ) ON CONFLICT (loan_id) DO UPDATE SET
            quote_id                = COALESCE(EXCLUDED.quote_id, loans.quote_id),
            state                   = EXCLUDED.state,
            principal_atomic        = EXCLUDED.principal_atomic,
            fee_atomic              = EXCLUDED.fee_atomic,
            debt_at_maturity_atomic = EXCLUDED.debt_at_maturity_atomic,
            outstanding_debt_atomic = EXCLUDED.outstanding_debt_atomic,
            collateral_hash         = CASE WHEN EXCLUDED.collateral_hash <> '' THEN EXCLUDED.collateral_hash ELSE loans.collateral_hash END,
            opened_tx_hash          = COALESCE(EXCLUDED.opened_tx_hash, loans.opened_tx_hash),
            health_factor           = EXCLUDED.health_factor,
            last_event_block        = GREATEST(loans.last_event_block, EXCLUDED.last_event_block),
            updated_at              = now()`,
		strings.ToLower(l.LoanID), qid, strings.ToLower(l.BorrowerAddress), l.State, l.SettlementAsset,
		l.PrincipalAtomic, l.FeeAtomic, l.DebtAtMaturityAtomic, l.OutstandingDebtAtomic,
		l.CollateralHash, l.PolicyVersion, l.OpenedAt, l.MaturityTs,
		nullIfEmptyPtr(l.OpenedTxHash), l.HealthFactor, eventBlock,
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

// MarkOverdue is called by the reconciler on LoanOverdue events.
// Transitions Active → Overdue and stamps the grace-period end timestamp.
func (s *Store) MarkOverdue(ctx context.Context, loanID string, maturedAt, gracePeriodEndsAt int64, blockNum uint64) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans
           SET state='overdue',
               grace_period_ends_at_unix = $2,
               last_event_block = GREATEST(COALESCE(last_event_block,0), $3),
               updated_at = now()
         WHERE loan_id = $1 AND state IN ('active', 'pending', 'overdue')`,
		strings.ToLower(loanID), gracePeriodEndsAt, int64(blockNum))
	return err
}

// MarkLiquidationTriggered is called on LiquidationTriggered events.
func (s *Store) MarkLiquidationTriggered(ctx context.Context, loanID string, triggeredAt int64, blockNum uint64) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans
           SET state='liquidation_pending',
               last_event_block = GREATEST(COALESCE(last_event_block,0), $2),
               updated_at = now()
         WHERE loan_id = $1 AND state IN ('overdue','active','liquidation_planned')`,
		strings.ToLower(loanID), int64(blockNum))
	return err
}

// LiquidationOutcome captures the final accounting numbers the reconciler
// extracts from LoanClosedByLiquidation events.
type LiquidationOutcome struct {
	RecoveredUsdcAtomic   string
	OpsFeeAtomic          string
	SurplusToBorrower     string
	LenderHaircutAtomic   string
	BadDebt               bool
	ClosedTxHash          string
	BlockNumber           uint64
}

// MarkLiquidated transitions a loan to closed_liquidated (or closed_bad_debt).
// Persists the full LoanClosedByLiquidation event payload for the UI.
func (s *Store) MarkLiquidated(ctx context.Context, loanID string, out LiquidationOutcome) error {
	finalState := "closed_liquidated"
	closeReason := "liquidated"
	if out.BadDebt {
		finalState = "closed_bad_debt"
		closeReason = "bad_debt"
	}
	_, err := s.db.Exec(ctx, `
        UPDATE loans
           SET state                   = $2,
               outstanding_debt_atomic = 0,
               closed_at_unix          = $3,
               closed_tx_hash          = $4,
               close_reason            = $5,
               bad_debt                = $6,
               recovered_usdc_atomic   = $7::numeric,
               ops_fee_atomic          = $8::numeric,
               surplus_returned_atomic = $9::numeric,
               lender_haircut_atomic   = $10::numeric,
               last_event_block        = GREATEST(COALESCE(last_event_block,0), $11),
               updated_at              = now()
         WHERE loan_id = $1`,
		strings.ToLower(loanID), finalState, time.Now().Unix(),
		strings.ToLower(out.ClosedTxHash), closeReason, out.BadDebt,
		out.RecoveredUsdcAtomic, out.OpsFeeAtomic,
		out.SurplusToBorrower, out.LenderHaircutAtomic,
		int64(out.BlockNumber))
	return err
}

// SetReserveDrawn updates the reserve_drawn_atomic accounting column after a
// BadDebtAbsorbed event is observed. Looks up the loan via the related plan.
func (s *Store) SetReserveDrawn(ctx context.Context, loanID, reserveDrawnAtomic string) error {
	if loanID == "" {
		return nil
	}
	_, err := s.db.Exec(ctx, `
        UPDATE loans
           SET reserve_drawn_atomic = $2::numeric, updated_at = now()
         WHERE loan_id = $1`, strings.ToLower(loanID), reserveDrawnAtomic)
	return err
}

// ListMaturedActive returns loans that are active and past `maturity_ts`.
// The keeper polls this to call markOverdue on-chain.
func (s *Store) ListMaturedActive(ctx context.Context, now int64, limit int) ([]*LoanRecord, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.db.Query(ctx, `
        SELECT `+loanColumns+`
          FROM loans
         WHERE state = 'active'
           AND maturity_ts <= $1
         ORDER BY maturity_ts ASC
         LIMIT $2`, now, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]*LoanRecord, 0, 8)
	for rows.Next() {
		l, err := scanLoan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// ListGraceExpired returns overdue loans whose grace window has elapsed.
// The keeper polls this to call triggerLiquidation on-chain.
func (s *Store) ListGraceExpired(ctx context.Context, now int64, limit int) ([]*LoanRecord, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.db.Query(ctx, `
        SELECT `+loanColumns+`
          FROM loans
         WHERE state = 'overdue'
           AND grace_period_ends_at_unix IS NOT NULL
           AND grace_period_ends_at_unix <= $1
         ORDER BY grace_period_ends_at_unix ASC
         LIMIT $2`, now, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]*LoanRecord, 0, 8)
	for rows.Next() {
		l, err := scanLoan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// MarkLiquidationPlanned moves an active/overdue loan to liquidation_pending.
// Kept for backwards-compat with the legacy LiquidationPlanned event path.
func (s *Store) MarkLiquidationPlanned(ctx context.Context, loanID string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE loans SET state='liquidation_pending', updated_at=now()
          WHERE loan_id=$1 AND state IN ('active','pending','overdue')`, strings.ToLower(loanID))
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
