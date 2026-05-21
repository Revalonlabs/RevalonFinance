package reconciler

import (
	"context"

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
