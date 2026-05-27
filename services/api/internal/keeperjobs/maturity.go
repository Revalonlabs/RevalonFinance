// Package keeperjobs hosts the cron-style chain-driving tasks the Revalon
// keeper service runs on a tight schedule. Today it implements:
//
//   - MaturityChecker: walks `loans` looking for matured-but-still-Active
//     records and submits markOverdue(loanId) so the borrower drops into
//     the grace window. Once the grace window expires, it submits
//     triggerLiquidation(loanId) so the executor can take over.
//
// Both transitions are idempotent on-chain (the contracts no-op when the
// state machine has already advanced), so duplicate keeper runs are safe.
//
// All on-chain work is logged into `keeper_jobs` so we have a durable audit
// trail and can debounce reruns across leader elections.
package keeperjobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/loans"
)

// TxSender is the minimal subset of *faucet.Wallet the keeper needs to send
// markOverdue / triggerLiquidation transactions. The interface lets tests
// swap in a deterministic stub without standing up an EVM mock.
type TxSender interface {
	SendCall(ctx context.Context, to common.Address, abiObj abi.ABI, method string, args ...any) (common.Hash, error)
}

// MaturityChecker drives Active→Overdue→LiquidationPending state changes.
type MaturityChecker struct {
	db     *db.Pool
	chain  *contracts.Client
	loans  *loans.Store
	wallet TxSender
	log    *zap.Logger

	// Throttles: how many loans to act on per tick.
	maxPerTick int

	// Cooldown between retries for the same loan (DB-backed).
	retryAfter time.Duration

	// `now` is overridable for tests; defaults to time.Now().Unix().
	now func() int64
}

// NewMaturityChecker requires a hot wallet with the KEEPER_ROLE on
// RelayLoanManager. Pass nil for the wallet to disable the on-chain side and
// run in read-only "preview" mode (still logs into keeper_jobs).
func NewMaturityChecker(
	pool *db.Pool,
	chain *contracts.Client,
	loanStore *loans.Store,
	wallet TxSender,
	log *zap.Logger,
) *MaturityChecker {
	return &MaturityChecker{
		db:         pool,
		chain:      chain,
		loans:      loanStore,
		wallet:     wallet,
		log:        log,
		maxPerTick: 25,
		retryAfter: 90 * time.Second,
		now:        func() int64 { return time.Now().Unix() },
	}
}

// Tick performs one maturity-check pass. Returns counts for observability.
type TickStats struct {
	MarkedOverdue        int
	TriggeredLiquidation int
	Errors               int
}

func (m *MaturityChecker) Tick(ctx context.Context) (TickStats, error) {
	if m.chain == nil || m.loans == nil {
		return TickStats{}, errors.New("keeperjobs: chain/loans missing")
	}
	now := m.now()
	stats := TickStats{}

	matured, err := m.loans.ListMaturedActive(ctx, now, m.maxPerTick)
	if err != nil {
		return stats, fmt.Errorf("listMaturedActive: %w", err)
	}
	for _, l := range matured {
		if !m.shouldAct(ctx, "maturity_check", l.LoanID) {
			continue
		}
		txHash, err := m.markOverdue(ctx, l.LoanID)
		if err != nil {
			stats.Errors++
			m.recordJobFailure(ctx, "maturity_check", l.LoanID, err)
			m.log.Warn("markOverdue", zap.String("loanId", l.LoanID), zap.Error(err))
			continue
		}
		stats.MarkedOverdue++
		m.recordJobSuccess(ctx, "maturity_check", l.LoanID, txHash.Hex())
	}

	expired, err := m.loans.ListGraceExpired(ctx, now, m.maxPerTick)
	if err != nil {
		return stats, fmt.Errorf("listGraceExpired: %w", err)
	}
	for _, l := range expired {
		if !m.shouldAct(ctx, "liquidation_trigger", l.LoanID) {
			continue
		}
		txHash, err := m.triggerLiquidation(ctx, l.LoanID)
		if err != nil {
			stats.Errors++
			m.recordJobFailure(ctx, "liquidation_trigger", l.LoanID, err)
			m.log.Warn("triggerLiquidation", zap.String("loanId", l.LoanID), zap.Error(err))
			continue
		}
		stats.TriggeredLiquidation++
		m.recordJobSuccess(ctx, "liquidation_trigger", l.LoanID, txHash.Hex())
	}

	if stats.MarkedOverdue+stats.TriggeredLiquidation > 0 {
		m.log.Info("keeper tick",
			zap.Int("markedOverdue", stats.MarkedOverdue),
			zap.Int("triggered", stats.TriggeredLiquidation),
			zap.Int("errors", stats.Errors),
		)
	}
	return stats, nil
}

func (m *MaturityChecker) markOverdue(ctx context.Context, loanID string) (common.Hash, error) {
	if m.wallet == nil {
		return common.Hash{}, errors.New("keeperjobs: wallet unset; KEEPER_PRIVATE_KEY missing")
	}
	idBytes, err := hexToBytes32(loanID)
	if err != nil {
		return common.Hash{}, err
	}
	return m.wallet.SendCall(ctx, m.chain.LoanManager, contracts.LoanManagerABI, "markOverdue", idBytes)
}

func (m *MaturityChecker) triggerLiquidation(ctx context.Context, loanID string) (common.Hash, error) {
	if m.wallet == nil {
		return common.Hash{}, errors.New("keeperjobs: wallet unset; KEEPER_PRIVATE_KEY missing")
	}
	idBytes, err := hexToBytes32(loanID)
	if err != nil {
		return common.Hash{}, err
	}
	return m.wallet.SendCall(ctx, m.chain.LoanManager, contracts.LoanManagerABI, "triggerLiquidation", idBytes)
}

// shouldAct returns false if we successfully acted on this (jobType, loanID)
// within the cooldown window, or if a queued job for it exists.
func (m *MaturityChecker) shouldAct(ctx context.Context, jobType, loanID string) bool {
	var lastRun *time.Time
	err := m.db.QueryRow(ctx, `
        SELECT last_run_at
          FROM keeper_jobs
         WHERE job_type = $1 AND target_id = $2
         ORDER BY job_id DESC
         LIMIT 1`, jobType, strings.ToLower(loanID)).Scan(&lastRun)
	if err != nil && !db.IsNoRows(err) {
		m.log.Warn("shouldAct query", zap.Error(err))
		return true // fail open — better to double-send than miss
	}
	if lastRun == nil {
		return true
	}
	if time.Since(*lastRun) < m.retryAfter {
		return false
	}
	return true
}

func (m *MaturityChecker) recordJobSuccess(ctx context.Context, jobType, loanID, txHash string) {
	_, err := m.db.Exec(ctx, `
        INSERT INTO keeper_jobs
            (job_type, target_id, payload_json, state, attempts,
             next_run_at, last_run_at, tx_hash)
        VALUES ($1, $2, '{}'::jsonb, 'succeeded', 1,
                now(), now(), $3)`,
		jobType, strings.ToLower(loanID), strings.ToLower(txHash))
	if err != nil {
		m.log.Warn("keeper job log", zap.Error(err))
	}
}

func (m *MaturityChecker) recordJobFailure(ctx context.Context, jobType, loanID string, errOut error) {
	_, err := m.db.Exec(ctx, `
        INSERT INTO keeper_jobs
            (job_type, target_id, payload_json, state, attempts,
             next_run_at, last_run_at, last_error)
        VALUES ($1, $2, '{}'::jsonb, 'failed', 1,
                now() + interval '90 seconds', now(), $3)`,
		jobType, strings.ToLower(loanID), errOut.Error())
	if err != nil {
		m.log.Warn("keeper job log", zap.Error(err))
	}
}

// hexToBytes32 parses a 0x-prefixed (or unprefixed) 32-byte hex string.
func hexToBytes32(h string) ([32]byte, error) {
	var out [32]byte
	cleaned := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(h)), "0x")
	if len(cleaned) != 64 {
		return out, fmt.Errorf("keeperjobs: bad loan id %q (need 32 bytes hex)", h)
	}
	b := common.FromHex("0x" + cleaned)
	copy(out[:], b)
	return out, nil
}
