// Package reconciler subscribes to LoanManager / LendingPool / Liquidation
// events and materialises them into the DB.
//
// Pattern:
//   1. Track last_processed_block per contract in `reconciler_state`.
//   2. Poll every N seconds with FilterLogs() (Alchemy doesn't always support WS
//      reliably on Amoy).
//   3. Wait for `BlockConfirmations` confirmations before treating an event as
//      final to survive reorgs (Polygon Amoy occasionally reorgs).
//   4. (tx_hash, log_index) uniqueness in `loan_events` gives exactly-once.
package reconciler

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/liquidation"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/quotes"
	"github.com/revalon/api/pkg/money"
)

const (
	pollInterval = 8 * time.Second
	// Alchemy free tier caps eth_getLogs to a 10-block range.
	// Override with RECONCILER_MAX_BLOCKS_PER_POLL env var when on a paid RPC.
	defaultMaxBlocksPerPoll = uint64(10)
)

// maxBlocksPerPoll is read from env at startup; falls back to the safe default above.
// Resolved via os.Getenv in New() so we don't import os at package init time.
var maxBlocksPerPoll = defaultMaxBlocksPerPoll

type Reconciler struct {
	chain        *contracts.Client
	loans        *loans.Store
	quotes       *quotes.Service
	pool         *lendingpool.Service
	liquidation  *liquidation.Service
	log          *zap.Logger
	confirmations uint64
}

func New(
	chain *contracts.Client,
	loanStore *loans.Store,
	quoteSvc *quotes.Service,
	poolSvc *lendingpool.Service,
	liqSvc *liquidation.Service,
	log *zap.Logger,
	confirmations uint64,
) *Reconciler {
	if confirmations == 0 {
		confirmations = 5
	}
	if v := os.Getenv("RECONCILER_MAX_BLOCKS_PER_POLL"); v != "" {
		if n, err := strconv.ParseUint(v, 10, 64); err == nil && n > 0 {
			maxBlocksPerPoll = n
		}
	}
	return &Reconciler{
		chain:         chain,
		loans:         loanStore,
		quotes:        quoteSvc,
		pool:          poolSvc,
		liquidation:   liqSvc,
		log:           log,
		confirmations: confirmations,
	}
}

// Run blocks until ctx is done. Polls every `pollInterval`.
func (r *Reconciler) Run(ctx context.Context) error {
	t := time.NewTicker(pollInterval)
	defer t.Stop()
	if err := r.tick(ctx); err != nil {
		r.log.Warn("reconciler tick", zap.Error(err))
	}
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-t.C:
			if err := r.tick(ctx); err != nil {
				r.log.Warn("reconciler tick", zap.Error(err))
			}
		}
	}
}

func (r *Reconciler) tick(ctx context.Context) error {
	head, err := r.chain.BlockNumber(ctx)
	if err != nil {
		return fmt.Errorf("reconciler: head: %w", err)
	}
	if head <= r.confirmations {
		return nil
	}
	finalised := head - r.confirmations

	if err := r.processLogs(ctx, "LoanManager", r.chain.LoanManager, finalised); err != nil {
		return fmt.Errorf("reconciler: loanmanager: %w", err)
	}
	if err := r.processLogs(ctx, "LendingPool", r.chain.LendingPool, finalised); err != nil {
		return fmt.Errorf("reconciler: lendingpool: %w", err)
	}
	if err := r.processLogs(ctx, "LiquidationExecutor", r.chain.LiquidationExecutor, finalised); err != nil {
		return fmt.Errorf("reconciler: executor: %w", err)
	}
	// Refresh pool snapshot (cheap).
	_ = r.pool.SyncFromChain(ctx)
	return nil
}

// maxChunksPerTick caps how many small RPC windows we walk per tick so a single
// reconciler iteration is bounded in latency. With 10-block windows that's still
// 500 blocks per tick of catch-up — fast enough for any 2s/block chain.
const maxChunksPerTick = 50

func (r *Reconciler) processLogs(ctx context.Context, name string, addr common.Address, head uint64) error {
	if addr == (common.Address{}) {
		return nil
	}
	last, err := r.loans.LastEventBlock(ctx, name, head-1)
	if err != nil {
		return err
	}
	if last >= head {
		return nil
	}

	cursor := last + 1
	for chunk := 0; chunk < maxChunksPerTick && cursor <= head; chunk++ {
		to := head
		if to-cursor+1 > maxBlocksPerPoll {
			to = cursor + maxBlocksPerPoll - 1
		}

		q := ethereum.FilterQuery{
			FromBlock: big.NewInt(int64(cursor)),
			ToBlock:   big.NewInt(int64(to)),
			Addresses: []common.Address{addr},
		}
		logs, err := r.chain.FilterLogs(ctx, q)
		if err != nil {
			return err
		}
		for _, lg := range logs {
			if err := r.dispatch(ctx, name, lg); err != nil {
				r.log.Warn("dispatch",
					zap.String("contract", name),
					zap.String("tx", lg.TxHash.Hex()),
					zap.Error(err))
				continue
			}
		}
		if err := r.loans.SetLastEventBlock(ctx, name, to); err != nil {
			return err
		}
		cursor = to + 1
	}
	return nil
}

func (r *Reconciler) dispatch(ctx context.Context, contract string, lg types.Log) error {
	if len(lg.Topics) == 0 {
		return nil
	}
	switch contract {
	case "LoanManager":
		return r.handleLoanManagerEvent(ctx, lg)
	case "LendingPool":
		return r.handleLendingPoolEvent(ctx, lg)
	case "LiquidationExecutor":
		return r.handleExecutorEvent(ctx, lg)
	}
	return nil
}

func (r *Reconciler) handleLoanManagerEvent(ctx context.Context, lg types.Log) error {
	abi := contracts.LoanManagerABI
	for _, ev := range []string{"LoanOpened", "LoanRepaid", "LiquidationPlanned", "LoanClosedByLiquidation"} {
		event, ok := abi.Events[ev]
		if !ok {
			continue
		}
		if lg.Topics[0] != event.ID {
			continue
		}
		switch ev {
		case "LoanOpened":
			return r.onLoanOpened(ctx, lg)
		case "LoanRepaid":
			return r.onLoanRepaid(ctx, lg)
		case "LiquidationPlanned":
			return r.onLiquidationPlanned(ctx, lg)
		case "LoanClosedByLiquidation":
			return r.onLoanClosedByLiquidation(ctx, lg)
		}
	}
	return nil
}

func (r *Reconciler) onLoanOpened(ctx context.Context, lg types.Log) error {
	abi := contracts.LoanManagerABI
	type body struct {
		Principal      *big.Int
		Fee            *big.Int
		DebtAtMaturity *big.Int
		MaturityTs     uint64
		PolicyVersion  uint64
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "LoanOpened", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	borrower := common.BytesToAddress(lg.Topics[2][12:]).Hex()
	quoteHashHex := lg.Topics[3].Hex()

	rec := &loans.LoanRecord{
		LoanID:                 loanID,
		BorrowerAddress:        strings.ToLower(borrower),
		State:                  "active",
		PrincipalAtomic:        b.Principal.String(),
		FeeAtomic:              b.Fee.String(),
		DebtAtMaturityAtomic:   b.DebtAtMaturity.String(),
		OutstandingDebtAtomic:  b.DebtAtMaturity.String(),
		SettlementAsset:        strings.ToLower(r.chain.SettlementAsset.Hex()),
		OpenedAt:               time.Now().Unix(),
		MaturityTs:             int64(b.MaturityTs),
		HealthFactor:           "1.50000000",
		CollateralHash:         "",
		PolicyVersion:          b.PolicyVersion,
		OpenedTxHash:           ptrStr(lg.TxHash.Hex()),
	}

	if err := r.loans.UpsertLoan(ctx, rec); err != nil {
		return err
	}
	// Match quote by digest (collateralHash + quoteHash). The signed digest is unique.
	if quoteID, err := r.quotes.FindByDigest(ctx, quoteHashHex); err == nil && quoteID != "" {
		_ = r.quotes.MarkConsumed(ctx, quoteID, lg.TxHash.Hex())
	}
	_ = r.loans.AppendEvent(ctx, loanID, "LoanOpened", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"principal":      b.Principal.String(),
		"fee":            b.Fee.String(),
		"debtAtMaturity": b.DebtAtMaturity.String(),
		"borrower":       strings.ToLower(borrower),
	})
	return nil
}

func (r *Reconciler) onLoanRepaid(ctx context.Context, lg types.Log) error {
	loanID := lg.Topics[1].Hex()
	if err := r.loans.MarkRepaid(ctx, loanID, lg.TxHash.Hex(), lg.BlockNumber); err != nil {
		return err
	}
	return r.loans.AppendEvent(ctx, loanID, "LoanRepaid", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{})
}

func (r *Reconciler) onLiquidationPlanned(ctx context.Context, lg types.Log) error {
	loanID := lg.Topics[1].Hex()
	_ = r.loans.MarkLiquidationPlanned(ctx, loanID)
	return r.loans.AppendEvent(ctx, loanID, "LiquidationPlanned", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{})
}

func (r *Reconciler) onLoanClosedByLiquidation(ctx context.Context, lg types.Log) error {
	abi := contracts.LoanManagerABI
	type body struct {
		RecoveredUsdc      *big.Int
		SurplusToBorrower  *big.Int
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "LoanClosedByLiquidation", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	if err := r.loans.MarkLiquidated(ctx, loanID, lg.TxHash.Hex(), lg.BlockNumber); err != nil {
		return err
	}
	return r.loans.AppendEvent(ctx, loanID, "LoanClosedByLiquidation", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"recoveredUsdc":     b.RecoveredUsdc.String(),
		"surplusToBorrower": b.SurplusToBorrower.String(),
	})
}

func (r *Reconciler) handleLendingPoolEvent(ctx context.Context, lg types.Log) error {
	abi := contracts.LendingPoolABI
	if dep, ok := abi.Events["Deposited"]; ok && lg.Topics[0] == dep.ID {
		var b struct {
			UsdcIn       *big.Int
			RlUsdcOut    *big.Int
			ExchangeRate *big.Int
		}
		if err := abi.UnpackIntoInterface(&b, "Deposited", lg.Data); err != nil {
			return err
		}
		lender := common.BytesToAddress(lg.Topics[1][12:]).Hex()
		_ = r.pool.ApplyDeposit(ctx, lender, b.UsdcIn, b.RlUsdcOut)
		return r.loans.AppendEvent(ctx, "", "Deposited", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
			"lender":       strings.ToLower(lender),
			"usdcIn":       b.UsdcIn.String(),
			"rlUsdcOut":    b.RlUsdcOut.String(),
			"exchangeRate": b.ExchangeRate.String(),
		})
	}
	if wd, ok := abi.Events["Withdrawn"]; ok && lg.Topics[0] == wd.ID {
		var b struct {
			RlUsdcIn     *big.Int
			UsdcOut      *big.Int
			ExchangeRate *big.Int
		}
		if err := abi.UnpackIntoInterface(&b, "Withdrawn", lg.Data); err != nil {
			return err
		}
		lender := common.BytesToAddress(lg.Topics[1][12:]).Hex()
		_ = r.pool.ApplyWithdraw(ctx, lender, b.UsdcOut, b.RlUsdcIn)
		return r.loans.AppendEvent(ctx, "", "Withdrawn", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
			"lender":       strings.ToLower(lender),
			"rlUsdcIn":     b.RlUsdcIn.String(),
			"usdcOut":      b.UsdcOut.String(),
			"exchangeRate": b.ExchangeRate.String(),
		})
	}
	return nil
}

func (r *Reconciler) handleExecutorEvent(ctx context.Context, lg types.Log) error {
	abi := contracts.LiquidationExecutorABI
	if step, ok := abi.Events["StepExecuted"]; ok && lg.Topics[0] == step.ID {
		var b struct {
			StepType        uint8
			ConditionId     [32]byte
			Amount          *big.Int
			ActualRecovery  *big.Int
			State           uint8
		}
		if err := abi.UnpackIntoInterface(&b, "StepExecuted", lg.Data); err != nil {
			return err
		}
		loanID := lg.Topics[1].Hex()
		_ = r.loans.AppendEvent(ctx, loanID, "StepExecuted", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
			"stepType":       b.StepType,
			"actualRecovery": money.FromBigInt(b.ActualRecovery).AtomicString(),
		})
	}
	return nil
}

// ─────────  helpers  ─────────

func ptrStr(s string) *string { return &s }

var _ = errors.New
