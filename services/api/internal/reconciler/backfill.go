package reconciler

import (
	"context"
	"strings"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/revalon/api/internal/contracts"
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
