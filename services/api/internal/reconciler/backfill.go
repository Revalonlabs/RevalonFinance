package reconciler

import (
	"context"
	"strings"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/lendingpool"
	"go.uber.org/zap"
)

// backfillPendingOpenSubmissions replays LoanOpened logs from txs the API recorded
// as open_submission but never linked to a loans row (reconciler started at head-1,
// RPC window missed, etc.).
func (r *Reconciler) backfillPendingOpenSubmissions(ctx context.Context) error {
	txHashes, err := r.loans.ListUnindexedOpenSubmissionTxHashes(ctx)
	if err != nil {
		return err
	}
	for _, txHash := range txHashes {
		hash := common.HexToHash(txHash)
		receipt, err := r.chain.TransactionReceipt(ctx, hash)
		if err != nil {
			r.log.Warn("backfill: receipt",
				zap.String("tx", txHash),
				zap.Error(err),
			)
			continue
		}
		if receipt.Status != types.ReceiptStatusSuccessful {
			continue
		}
		for _, lg := range receipt.Logs {
			if lg.Address != r.chain.LoanManager {
				continue
			}
			if len(lg.Topics) == 0 {
				continue
			}
			ev, ok := contracts.LoanManagerABI.Events["LoanOpened"]
			if !ok || lg.Topics[0] != ev.ID {
				continue
			}
			if err := r.onLoanOpened(ctx, *lg); err != nil {
				r.log.Warn("backfill: LoanOpened",
					zap.String("tx", txHash),
					zap.Error(err),
				)
			} else {
				r.log.Info("backfill: indexed LoanOpened",
					zap.String("tx", txHash),
					zap.Uint64("block", lg.BlockNumber),
				)
			}
		}
	}
	return nil
}

// backfillPendingRepaySubmissions is the symmetric counterpart of
// backfillPendingOpenSubmissions. It replays LoanRepaid logs from txs the
// API recorded via POST /repay-submission but whose loan row is still in a
// non-terminal state (active / overdue / liquidation_*). This is what
// rescues stuck loans when the main log-scan cursor is many blocks behind
// head — e.g. after a long downtime on a free-tier RPC, the cursor needs
// hours to walk forward 10 blocks at a time, but a stuck repay needs to
// reconcile in seconds, not hours.
//
// Lookup is bounded (LIMIT 100 in the DB query) so a backlog of repays
// can't blow up tick latency. We bail on any individual loan that fails
// to decode rather than aborting the whole loop — the next tick retries.
func (r *Reconciler) backfillPendingRepaySubmissions(ctx context.Context) error {
	pending, err := r.loans.ListUnindexedRepaySubmissions(ctx)
	if err != nil {
		return err
	}
	if len(pending) == 0 {
		return nil
	}
	repaidTopic, ok := contracts.LoanManagerABI.Events["LoanRepaid"]
	if !ok {
		return nil // ABI shouldn't be missing this event; skip silently
	}
	for _, p := range pending {
		hash := common.HexToHash(p.TxHash)
		receipt, err := r.chain.TransactionReceipt(ctx, hash)
		if err != nil {
			r.log.Warn("repay-backfill: receipt",
				zap.String("loan", p.LoanID),
				zap.String("tx", p.TxHash),
				zap.Error(err),
			)
			continue
		}
		if receipt == nil || receipt.Status != types.ReceiptStatusSuccessful {
			// Tx reverted or not yet mined — nothing to backfill.
			// Reconciler will keep checking on the next tick.
			continue
		}
		var matched bool
		for _, lg := range receipt.Logs {
			if lg == nil || lg.Address != r.chain.LoanManager {
				continue
			}
			if len(lg.Topics) < 2 || lg.Topics[0] != repaidTopic.ID {
				continue
			}
			// Topic[1] is the loan ID. Guard against batched txs that
			// emitted LoanRepaid for a different loan in the same tx.
			if !strings.EqualFold(lg.Topics[1].Hex(), p.LoanID) {
				continue
			}
			if err := r.onLoanRepaid(ctx, *lg); err != nil {
				r.log.Warn("repay-backfill: onLoanRepaid",
					zap.String("loan", p.LoanID),
					zap.String("tx", p.TxHash),
					zap.Error(err),
				)
				continue
			}
			r.log.Info("repay-backfill: closed loan from receipt",
				zap.String("loan", p.LoanID),
				zap.String("tx", p.TxHash),
				zap.Uint64("block", lg.BlockNumber),
			)
			matched = true
			break
		}
		if !matched {
			r.log.Warn("repay-backfill: no LoanRepaid in receipt",
				zap.String("loan", p.LoanID),
				zap.String("tx", p.TxHash),
			)
		}
	}
	return nil
}

// backfillPendingPoolSubmissions is the pool-side counterpart of the
// open/repay backfills above. It chases pool Deposited / Withdrawn events
// directly from `eth_getTransactionReceipt`, which (unlike `eth_getLogs`) is
// not subject to the 10-block window limit on free-tier Alchemy. Without it,
// after any meaningful chain backlog a lender's deposit / withdraw can be
// invisible in /portfolio for hours while the cursor walks forward 10 blocks
// at a time.
//
// The submission row is recorded by `POST /pool/{deposit,withdraw}-submission`
// the moment the wallet broadcasts. On each tick we pull a bounded batch of
// `indexed_at IS NULL` rows, fetch the receipt, and re-dispatch the matching
// pool log through `handleLendingPoolEvent` — the same code path the log-scan
// uses — so `loan_events`, `lender_positions` and the SSE hub all stay in
// strict lockstep with the block-walk cursor. The append-only
// (`tx_hash`, `log_index`) uniqueness guarantees that when the slow scan
// eventually reaches the same block, the second insertion is a no-op.
func (r *Reconciler) backfillPendingPoolSubmissions(ctx context.Context) error {
	if r.pool == nil || r.chain.LendingPool == (common.Address{}) {
		return nil
	}
	pending, err := r.pool.ListUnindexedSubmissions(ctx, 50)
	if err != nil {
		return err
	}
	if len(pending) == 0 {
		return nil
	}

	depositTopic, hasDep := contracts.LendingPoolABI.Events["Deposited"]
	withdrawTopic, hasWd := contracts.LendingPoolABI.Events["Withdrawn"]
	if !hasDep || !hasWd {
		return nil // ABI shouldn't be missing these; degrade silently
	}

	for _, p := range pending {
		hash := common.HexToHash(p.TxHash)
		receipt, err := r.chain.TransactionReceipt(ctx, hash)
		if err != nil {
			r.log.Warn("pool-backfill: receipt",
				zap.String("tx", p.TxHash),
				zap.String("lender", p.LenderAddress),
				zap.Error(err),
			)
			continue
		}
		if receipt == nil || receipt.Status != types.ReceiptStatusSuccessful {
			// Tx reverted, dropped, or not yet mined — leave the row
			// pending so a later tick retries. We do NOT mark indexed.
			continue
		}

		// Which event are we expecting in this receipt?
		var (
			expectedTopic common.Hash
			eventName     string
		)
		switch p.Kind {
		case lendingpool.SubmissionDeposit:
			expectedTopic = depositTopic.ID
			eventName = "Deposited"
		case lendingpool.SubmissionWithdraw:
			expectedTopic = withdrawTopic.ID
			eventName = "Withdrawn"
		default:
			r.log.Warn("pool-backfill: unknown kind",
				zap.String("tx", p.TxHash),
				zap.String("kind", string(p.Kind)),
			)
			continue
		}

		// Find the matching log: same contract, right topic[0], indexed
		// lender topic[1] matches the submitter. The lender check guards
		// against batched txs that emitted Deposited/Withdrawn for another
		// address in the same receipt (rare, but cheap to defend against).
		var matched bool
		for _, lg := range receipt.Logs {
			if lg == nil || lg.Address != r.chain.LendingPool {
				continue
			}
			if len(lg.Topics) < 2 || lg.Topics[0] != expectedTopic {
				continue
			}
			lender := common.BytesToAddress(lg.Topics[1][12:]).Hex()
			if !strings.EqualFold(lender, p.LenderAddress) {
				continue
			}
			// Reuse the canonical dispatch path so loan_events, lender_positions
			// and SSE all stay in lockstep with the block-walk cursor.
			if err := r.handleLendingPoolEvent(ctx, *lg); err != nil {
				r.log.Warn("pool-backfill: dispatch",
					zap.String("tx", p.TxHash),
					zap.String("event", eventName),
					zap.Error(err),
				)
				continue
			}
			r.log.Info("pool-backfill: indexed",
				zap.String("tx", p.TxHash),
				zap.String("event", eventName),
				zap.String("lender", p.LenderAddress),
				zap.Uint64("block", lg.BlockNumber),
			)
			matched = true
			break
		}

		if !matched {
			// Tx succeeded but didn't carry the expected event — likely the
			// UI persisted the wrong tx hash. Mark indexed so we don't busy-
			// loop on it forever; the slow scan will still pick up any real
			// Deposited/Withdrawn we genuinely missed (because the
			// loan_events insert is idempotent on tx_hash + log_index).
			r.log.Warn("pool-backfill: no matching event in receipt; giving up on row",
				zap.String("tx", p.TxHash),
				zap.String("expected", eventName),
				zap.String("lender", p.LenderAddress),
			)
		}

		// Always mark indexed when the tx itself was successful (either we
		// dispatched, or we're giving up on a tx that doesn't carry the
		// expected event — see comment above).
		if err := r.pool.MarkSubmissionIndexed(ctx, p.ID); err != nil {
			r.log.Warn("pool-backfill: mark indexed",
				zap.Int64("id", p.ID),
				zap.Error(err),
			)
		}
	}
	return nil
}

// bootstrapStartBlock picks where to begin log scanning when reconciler_state is empty.
func (r *Reconciler) bootstrapStartBlock(ctx context.Context, head uint64) uint64 {
	if r.bootstrapFromEnv != 0 {
		if r.bootstrapFromEnv > head {
			return 0
		}
		return r.bootstrapFromEnv
	}
	// Earliest open_submission gives a good lower bound when env is unset.
	if minBlock, err := r.loans.MinOpenSubmissionBlock(ctx); err == nil && minBlock > 0 {
		if minBlock > 500 {
			return minBlock - 500
		}
		return 0
	}
	lookback := r.lookbackBlocks
	if lookback == 0 {
		lookback = 200_000
	}
	if head > lookback {
		return head - lookback
	}
	return 0
}
