// Package reconciler subscribes to LoanManager / LendingPool / Liquidation
// events and materialises them into the DB.
//
// Pattern:
//  1. Track last_processed_block per contract in `reconciler_state`.
//  2. Poll every N seconds with FilterLogs() (Alchemy doesn't always support WS
//     reliably on Amoy).
//  3. Wait for `BlockConfirmations` confirmations before treating an event as
//     final to survive reorgs (Polygon Amoy occasionally reorgs).
//  4. (tx_hash, log_index) uniqueness in `loan_events` gives exactly-once.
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
	"github.com/revalon/api/internal/streams"
	"github.com/revalon/api/pkg/money"
)

const (
	defaultPollInterval = 8 * time.Second
	// Alchemy free tier caps eth_getLogs to a 10-block range.
	// Override with RECONCILER_MAX_BLOCKS_PER_POLL env var when on a paid RPC.
	defaultMaxBlocksPerPoll = uint64(10)
)

// maxBlocksPerPoll is read from env at startup; falls back to the safe default above.
var maxBlocksPerPoll = defaultMaxBlocksPerPoll

func envPollInterval() time.Duration {
	v := os.Getenv("RECONCILER_POLL_INTERVAL_SECONDS")
	if v == "" {
		return defaultPollInterval
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 5 {
		return defaultPollInterval
	}
	return time.Duration(n) * time.Second
}

func envPoolSyncEveryNTicks() uint64 {
	v := os.Getenv("RECONCILER_POOL_SYNC_EVERY_N")
	if v == "" {
		return 1
	}
	n, err := strconv.ParseUint(v, 10, 64)
	if err != nil || n < 1 {
		return 1
	}
	return n
}

type Reconciler struct {
	chain            *contracts.Client
	loans            *loans.Store
	quotes           *quotes.Service
	pool             *lendingpool.Service
	liquidation      *liquidation.Service
	log              *zap.Logger
	confirmations    uint64
	bootstrapFromEnv uint64
	// hub is the SSE pub/sub used to push events to the RealtimeProvider
	// on the frontend. Optional — nil means polling-only mode (legacy).
	hub            *streams.Hub
	lookbackBlocks uint64
	pollInterval   time.Duration
	poolSyncEveryN uint64
	tickCount      uint64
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
	rec := &Reconciler{
		chain:          chain,
		loans:          loanStore,
		quotes:         quoteSvc,
		pool:           poolSvc,
		liquidation:    liqSvc,
		log:            log,
		confirmations:  confirmations,
		lookbackBlocks: 200_000,
		pollInterval:   envPollInterval(),
		poolSyncEveryN: envPoolSyncEveryNTicks(),
	}
	if v := os.Getenv("RECONCILER_START_BLOCK"); v != "" {
		if n, err := strconv.ParseUint(v, 10, 64); err == nil {
			rec.bootstrapFromEnv = n
		}
	}
	if v := os.Getenv("RECONCILER_LOOKBACK_BLOCKS"); v != "" {
		if n, err := strconv.ParseUint(v, 10, 64); err == nil && n > 0 {
			rec.lookbackBlocks = n
		}
	}
	return rec
}

// SetHub plugs the SSE pub/sub into the reconciler. Optional — call this
// after constructor in main.go. Without it, the reconciler still updates the
// DB but never pushes events (the frontend falls back to polling).
func (r *Reconciler) SetHub(h *streams.Hub) {
	r.hub = h
}

// publish is a nil-safe wrapper for r.hub.Publish. Use this in handlers so
// reconciler tests (which don't wire a hub) keep passing.
func (r *Reconciler) publish(address string, evt streams.Event) {
	if r.hub == nil {
		return
	}
	r.hub.Publish(address, evt)
}

// publishAll fans an event to every connected client. Used for global state
// changes (pool stats, policy version bump).
func (r *Reconciler) publishAll(evt streams.Event) {
	if r.hub == nil {
		return
	}
	r.hub.PublishAll(evt)
}

// borrowerForLoan looks up the borrower address by loan id — only used when
// the on-chain event doesn't carry the borrower itself (LoanRepaid,
// LoanOverdue, etc). Best-effort; missing loans return "" and the publish is
// a no-op for address-scoped subscribers (broadcast subs still receive it).
func (r *Reconciler) borrowerForLoan(ctx context.Context, loanID string) string {
	l, err := r.loans.Get(ctx, loanID)
	if err != nil || l == nil {
		return ""
	}
	return strings.ToLower(l.BorrowerAddress)
}

// Run blocks until ctx is done. Polls every `pollInterval`.
func (r *Reconciler) Run(ctx context.Context) error {
	interval := r.pollInterval
	if interval <= 0 {
		interval = defaultPollInterval
	}
	t := time.NewTicker(interval)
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
	r.tickCount++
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
	// Refresh pool snapshot — 7 eth_call per sync. Skip most ticks in dev via
	// RECONCILER_POOL_SYNC_EVERY_N; event handlers still update lender rows.
	everyN := r.poolSyncEveryN
	if everyN < 1 {
		everyN = 1
	}
	if everyN == 1 || r.tickCount%everyN == 0 {
		_ = r.pool.SyncFromChain(ctx)
	}
	// Replay openLoan txs that predated reconciler bootstrap (fixes stuck "confirming").
	if err := r.backfillPendingOpenSubmissions(ctx); err != nil {
		r.log.Warn("reconciler: backfill pending opens", zap.Error(err))
	}
	// Replay repayFullAndClose txs the API recorded but the log-scan cursor
	// hasn't yet reached. Critical when the cursor is many blocks behind
	// head (Alchemy free-tier 10-blocks-per-call cap means catch-up after a
	// long downtime can take hours; this closes stuck repays in seconds).
	if err := r.backfillPendingRepaySubmissions(ctx); err != nil {
		r.log.Warn("reconciler: backfill pending repays", zap.Error(err))
	}
	// Same fast-path for pool deposit / withdraw submissions: receipt-based
	// (not subject to the 10-block log-scan limit), so /portfolio reflects a
	// fresh lender action within one tick (~8s) instead of waiting hours for
	// the block-by-block cursor. See backfill.go for the full rationale.
	if err := r.backfillPendingPoolSubmissions(ctx); err != nil {
		r.log.Warn("reconciler: backfill pool submissions", zap.Error(err))
	}
	if err := r.rehydrateLoansMissingCollateral(ctx); err != nil {
		r.log.Warn("reconciler: rehydrate collateral", zap.Error(err))
	}
	// Surface "I'm way behind head" so dashboards / on-call notice. Without
	// this the reconciler silently catches up over hours and the UI shows
	// stale loan states with no visible explanation.
	r.warnIfFarBehind(ctx, finalised)
	return nil
}

// warnIfFarBehind emits a WARN log when the LoanManager cursor lags head by
// more than `farBehindThreshold` blocks. At Alchemy free-tier rates this is
// the canary for "your reconciler can't keep up with chain volume — either
// upgrade RPC tier or run more reconciler workers". The repay-backfill
// loop above keeps the user-facing UX correct in the meantime.
const farBehindThreshold = uint64(2_000)

func (r *Reconciler) warnIfFarBehind(ctx context.Context, head uint64) {
	if r.chain.LoanManager == (common.Address{}) {
		return
	}
	cursor, err := r.loans.LastEventBlock(ctx, "LoanManager", 0)
	if err != nil || cursor == 0 {
		return
	}
	if head > cursor && head-cursor > farBehindThreshold {
		r.log.Warn("reconciler: LoanManager cursor far behind head",
			zap.Uint64("cursor", cursor),
			zap.Uint64("head", head),
			zap.Uint64("lag_blocks", head-cursor),
			zap.String("hint", "increase RECONCILER_MAX_BLOCKS_PER_POLL on paid RPC tier, or rely on repay-backfill"),
		)
	}
}

// maxChunksPerTick caps how many small RPC windows we walk per tick so a single
// reconciler iteration is bounded in latency. With 10-block windows that's still
// 500 blocks per tick of catch-up — fast enough for any 2s/block chain.
const maxChunksPerTick = 50

func (r *Reconciler) processLogs(ctx context.Context, name string, addr common.Address, head uint64) error {
	if addr == (common.Address{}) {
		return nil
	}
	last, err := r.loans.LastEventBlock(ctx, name, 0)
	if err != nil {
		return err
	}
	hasState, err := r.loans.HasReconcilerState(ctx, name)
	if err != nil {
		return err
	}
	if !hasState {
		start := r.bootstrapStartBlock(ctx, head)
		if start > 0 {
			last = start - 1
		} else {
			last = 0
		}
		r.log.Info("reconciler: bootstrap scan",
			zap.String("contract", name),
			zap.Uint64("fromBlock", start),
			zap.Uint64("head", head),
		)
	} else if last == 0 && head > 0 {
		// Legacy rows may have been seeded at 0; still walk history once.
		last = r.bootstrapStartBlock(ctx, head)
		if last > 0 {
			last--
		}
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
				// Do not advance reconciler_state for this chunk — a failed dispatch
				// (e.g. UpsertLoan error) must be retried next tick; advancing would
				// permanently skip the log (seen on Amoy when LoanOpened lagged UI).
				return fmt.Errorf("reconciler: dispatch %s block %d tx %s idx %d: %w",
					name, lg.BlockNumber, lg.TxHash.Hex(), lg.Index, err)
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
	events := []string{
		"LoanOpened",
		"LoanRepaid",
		"LoanOverdue",
		"LiquidationTriggered",
		"LiquidationPlanned",
		"LoanClosedByLiquidation",
	}
	for _, ev := range events {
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
		case "LoanOverdue":
			return r.onLoanOverdue(ctx, lg)
		case "LiquidationTriggered":
			return r.onLiquidationTriggered(ctx, lg)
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
	loanID := strings.ToLower(lg.Topics[1].Hex())
	borrower := strings.ToLower(common.BytesToAddress(lg.Topics[2][12:]).Hex())
	quoteHashHex := strings.ToLower(lg.Topics[3].Hex())

	openedAt := time.Now().Unix()
	if header, err := r.chain.HeaderByNumber(ctx, big.NewInt(int64(lg.BlockNumber))); err == nil && header != nil {
		openedAt = int64(header.Time)
	}

	rec := &loans.LoanRecord{
		LoanID:                loanID,
		BorrowerAddress:       borrower,
		State:                 "active",
		PrincipalAtomic:       b.Principal.String(),
		FeeAtomic:             b.Fee.String(),
		DebtAtMaturityAtomic:  b.DebtAtMaturity.String(),
		OutstandingDebtAtomic: b.DebtAtMaturity.String(),
		SettlementAsset:       strings.ToLower(r.chain.SettlementAsset.Hex()),
		OpenedAt:              openedAt,
		MaturityTs:            int64(b.MaturityTs),
		HealthFactor:          "1.50000000",
		CollateralHash:        "0x0000000000000000000000000000000000000000000000000000000000000000",
		PolicyVersion:         b.PolicyVersion,
		OpenedTxHash:          ptrStr(strings.ToLower(lg.TxHash.Hex())),
	}

	quoteID := ""
	if id, err := r.quotes.FindByDigest(ctx, quoteHashHex); err == nil && id != "" {
		quoteID = id
		if legs, hash, err := r.quotes.CollateralLegsForQuote(ctx, quoteID); err == nil {
			rec.CollateralHash = hash
			if len(legs) > 0 {
				_ = r.loans.UpsertCollateral(ctx, loanID, legs)
			}
		}
	}

	if err := r.loans.UpsertLoan(ctx, rec, int64(lg.BlockNumber), quoteID); err != nil {
		return err
	}
	if quoteID != "" {
		_ = r.quotes.MarkConsumed(ctx, quoteID, lg.TxHash.Hex())
	}
	// Fee is encoded in the quote and due at repay; on-chain split runs in repayFullAndClose → accrueYield.
	if err := r.loans.RecordOriginationFeeDeferred(ctx, loanID, b.Fee.String()); err != nil {
		r.log.Warn("loan fee ledger", zap.String("loanId", loanID), zap.Error(err))
	}
	_ = r.loans.AppendEvent(ctx, loanID, "LoanOpened", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"principal":      b.Principal.String(),
		"fee":            b.Fee.String(),
		"debtAtMaturity": b.DebtAtMaturity.String(),
		"borrower":       borrower,
		"quoteId":        quoteID,
	})
	// Push to RealtimeProvider subscribers (frontend SSE).
	r.publish(borrower, streams.Event{
		Type: "loan.opened",
		Payload: map[string]any{
			"loanId":         loanID,
			"borrower":       borrower,
			"principal":      b.Principal.String(),
			"debtAtMaturity": b.DebtAtMaturity.String(),
			"maturityTs":     b.MaturityTs,
			"txHash":         strings.ToLower(lg.TxHash.Hex()),
			"blockNumber":    lg.BlockNumber,
		},
	})
	return nil
}

func (r *Reconciler) onLoanRepaid(ctx context.Context, lg types.Log) error {
	loanID := lg.Topics[1].Hex()
	type body struct {
		TotalRepaid *big.Int
		Fee         *big.Int
	}
	var b body
	if err := contracts.LoanManagerABI.UnpackIntoInterface(&b, "LoanRepaid", lg.Data); err != nil {
		return err
	}
	// Resolve borrower BEFORE mark so the row still exists if anything below
	// fails. The hub publish is best-effort and only used for the SSE push.
	borrower := r.borrowerForLoan(ctx, loanID)
	if err := r.loans.MarkRepaid(ctx, loanID, lg.TxHash.Hex(), lg.BlockNumber); err != nil {
		return err
	}
	_ = r.loans.MarkOriginationFeeCollected(ctx, loanID, lg.TxHash.Hex())
	r.publish(borrower, streams.Event{
		Type: "loan.repaid",
		Payload: map[string]any{
			"loanId":      strings.ToLower(loanID),
			"borrower":    borrower,
			"totalRepaid": b.TotalRepaid.String(),
			"fee":         b.Fee.String(),
			"txHash":      strings.ToLower(lg.TxHash.Hex()),
			"blockNumber": lg.BlockNumber,
		},
	})
	return r.loans.AppendEvent(ctx, loanID, "LoanRepaid", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"totalRepaid": b.TotalRepaid.String(),
		"fee":         b.Fee.String(),
	})
}

func (r *Reconciler) onLoanOverdue(ctx context.Context, lg types.Log) error {
	abi := contracts.LoanManagerABI
	type body struct {
		MaturedAt         uint64
		GracePeriodEndsAt *big.Int // uint48 — decoded as *big.Int by go-ethereum
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "LoanOverdue", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	graceEnds := int64(0)
	if b.GracePeriodEndsAt != nil {
		graceEnds = b.GracePeriodEndsAt.Int64()
	}
	borrower := r.borrowerForLoan(ctx, loanID)
	if err := r.loans.MarkOverdue(ctx, loanID, int64(b.MaturedAt), graceEnds, lg.BlockNumber); err != nil {
		return err
	}
	r.publish(borrower, streams.Event{
		Type: "loan.overdue",
		Payload: map[string]any{
			"loanId":            strings.ToLower(loanID),
			"borrower":          borrower,
			"maturedAt":         b.MaturedAt,
			"gracePeriodEndsAt": graceEnds,
		},
	})
	return r.loans.AppendEvent(ctx, loanID, "LoanOverdue", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"maturedAt":         b.MaturedAt,
		"gracePeriodEndsAt": graceEnds,
	})
}

func (r *Reconciler) onLiquidationTriggered(ctx context.Context, lg types.Log) error {
	abi := contracts.LoanManagerABI
	type body struct {
		TriggeredAt *big.Int
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "LiquidationTriggered", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	triggeredAt := int64(0)
	if b.TriggeredAt != nil {
		triggeredAt = b.TriggeredAt.Int64()
	}
	borrower := r.borrowerForLoan(ctx, loanID)
	if err := r.loans.MarkLiquidationTriggered(ctx, loanID, triggeredAt, lg.BlockNumber); err != nil {
		return err
	}
	r.publish(borrower, streams.Event{
		Type: "loan.liquidation_pending",
		Payload: map[string]any{
			"loanId":      strings.ToLower(loanID),
			"borrower":    borrower,
			"triggeredAt": triggeredAt,
		},
	})
	return r.loans.AppendEvent(ctx, loanID, "LiquidationTriggered", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"triggeredAt": triggeredAt,
	})
}

func (r *Reconciler) onLiquidationPlanned(ctx context.Context, lg types.Log) error {
	// Legacy event — current contract suite does not emit this any more, but
	// existing testnet history may still contain a tail of these logs.
	loanID := lg.Topics[1].Hex()
	_ = r.loans.MarkLiquidationPlanned(ctx, loanID)
	return r.loans.AppendEvent(ctx, loanID, "LiquidationPlanned", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{})
}

func (r *Reconciler) onLoanClosedByLiquidation(ctx context.Context, lg types.Log) error {
	abi := contracts.LoanManagerABI
	type body struct {
		RecoveredUsdc     *big.Int
		OpsFeeAtomic      *big.Int
		SurplusToBorrower *big.Int
		LenderHaircut     *big.Int
		BadDebt           bool
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "LoanClosedByLiquidation", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	borrower := r.borrowerForLoan(ctx, loanID)
	if err := r.loans.MarkLiquidated(ctx, loanID, loans.LiquidationOutcome{
		RecoveredUsdcAtomic: b.RecoveredUsdc.String(),
		OpsFeeAtomic:        b.OpsFeeAtomic.String(),
		SurplusToBorrower:   b.SurplusToBorrower.String(),
		LenderHaircutAtomic: b.LenderHaircut.String(),
		BadDebt:             b.BadDebt,
		ClosedTxHash:        lg.TxHash.Hex(),
		BlockNumber:         lg.BlockNumber,
	}); err != nil {
		return err
	}
	if r.liquidation != nil {
		if err := r.liquidation.RecordLoanFinalised(ctx, loanID, lg.TxHash.Hex(), b); err != nil {
			r.log.Warn("liq finalise", zap.String("loanId", loanID), zap.Error(err))
		}
	}
	finalState := "closed_liquidated"
	if b.BadDebt {
		finalState = "closed_bad_debt"
	}
	r.publish(borrower, streams.Event{
		Type: "loan." + finalState,
		Payload: map[string]any{
			"loanId":            strings.ToLower(loanID),
			"borrower":          borrower,
			"recoveredUsdc":     b.RecoveredUsdc.String(),
			"opsFeeAtomic":      b.OpsFeeAtomic.String(),
			"surplusToBorrower": b.SurplusToBorrower.String(),
			"lenderHaircut":     b.LenderHaircut.String(),
			"badDebt":           b.BadDebt,
			"txHash":            strings.ToLower(lg.TxHash.Hex()),
		},
	})
	return r.loans.AppendEvent(ctx, loanID, "LoanClosedByLiquidation", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"recoveredUsdc":     b.RecoveredUsdc.String(),
		"opsFeeAtomic":      b.OpsFeeAtomic.String(),
		"surplusToBorrower": b.SurplusToBorrower.String(),
		"lenderHaircut":     b.LenderHaircut.String(),
		"badDebt":           b.BadDebt,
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
		lenderLower := strings.ToLower(lender)
		// Dedup at the (tx_hash, log_index) layer first. Both the slow
		// block-scan and the receipt-backfill path land here for the same
		// chain log, and ApplyDeposit is *additive* on lender_positions —
		// double-applying would mint phantom rlUSDC in the ledger. The
		// TryAppendEvent insert returns inserted=false if the row is
		// already present, in which case we no-op the rest of this branch.
		inserted, err := r.loans.TryAppendEvent(ctx, "", "Deposited", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
			"lender":       lenderLower,
			"usdcIn":       b.UsdcIn.String(),
			"rlUsdcOut":    b.RlUsdcOut.String(),
			"exchangeRate": b.ExchangeRate.String(),
		})
		if err != nil {
			return err
		}
		if !inserted {
			return nil // already processed; SSE was emitted on first pass
		}
		if r.pool != nil {
			if err := r.pool.ApplyDeposit(ctx, lenderLower, b.UsdcIn, b.RlUsdcOut); err != nil {
				return fmt.Errorf("Deposited: ApplyDeposit: %w", err)
			}
		}
		// Notify the specific lender + push a pool.updated to everyone
		// subscribed (cheap — pool stats are public).
		r.publish(lenderLower, streams.Event{
			Type: "lender.deposited",
			Payload: map[string]any{
				"lender":       lenderLower,
				"usdcIn":       b.UsdcIn.String(),
				"rlUsdcOut":    b.RlUsdcOut.String(),
				"exchangeRate": b.ExchangeRate.String(),
				"txHash":       strings.ToLower(lg.TxHash.Hex()),
			},
		})
		r.publishAll(streams.Event{Type: "pool.updated", Payload: map[string]any{"reason": "deposit"}})
		return nil
	}
	if y, ok := abi.Events["YieldAccrued"]; ok && lg.Topics[0] == y.ID {
		var b struct {
			FeeIn      *big.Int
			ToLenders  *big.Int
			ToTreasury *big.Int
			ToReserve  *big.Int
		}
		if err := abi.UnpackIntoInterface(&b, "YieldAccrued", lg.Data); err != nil {
			return err
		}
		return r.loans.AppendEvent(ctx, "", "YieldAccrued", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
			"feeIn":      b.FeeIn.String(),
			"toLenders":  b.ToLenders.String(),
			"toTreasury": b.ToTreasury.String(),
			"toReserve":  b.ToReserve.String(),
		})
	}
	if bad, ok := abi.Events["BadDebtAbsorbed"]; ok && lg.Topics[0] == bad.ID {
		var b struct {
			Shortfall       *big.Int
			FromReserveFund *big.Int
			LenderHaircut   *big.Int
		}
		if err := abi.UnpackIntoInterface(&b, "BadDebtAbsorbed", lg.Data); err != nil {
			return err
		}
		if r.liquidation != nil {
			_ = r.liquidation.RecordBadDebt(ctx, liquidation.BadDebtEvent{
				ShortfallAtomic:     b.Shortfall.String(),
				FromReserveAtomic:   b.FromReserveFund.String(),
				LenderHaircutAtomic: b.LenderHaircut.String(),
				BlockNumber:         lg.BlockNumber,
				TxHash:              lg.TxHash.Hex(),
				LogIndex:            int(lg.Index),
			})
		}
		return r.loans.AppendEvent(ctx, "", "BadDebtAbsorbed", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
			"shortfall":       b.Shortfall.String(),
			"fromReserveFund": b.FromReserveFund.String(),
			"lenderHaircut":   b.LenderHaircut.String(),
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
		lenderLower := strings.ToLower(lender)
		// Same dedup-first pattern as Deposited above. ApplyWithdraw is
		// subtractive on lender_positions — double-applying would over-burn
		// the ledger and the UI would conclude the lender has negative
		// principal.
		inserted, err := r.loans.TryAppendEvent(ctx, "", "Withdrawn", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
			"lender":       lenderLower,
			"rlUsdcIn":     b.RlUsdcIn.String(),
			"usdcOut":      b.UsdcOut.String(),
			"exchangeRate": b.ExchangeRate.String(),
		})
		if err != nil {
			return err
		}
		if !inserted {
			return nil
		}
		if r.pool != nil {
			if err := r.pool.ApplyWithdraw(ctx, lenderLower, b.UsdcOut, b.RlUsdcIn); err != nil {
				return fmt.Errorf("Withdrawn: ApplyWithdraw: %w", err)
			}
		}
		r.publish(lenderLower, streams.Event{
			Type: "lender.withdrew",
			Payload: map[string]any{
				"lender":       lenderLower,
				"rlUsdcIn":     b.RlUsdcIn.String(),
				"usdcOut":      b.UsdcOut.String(),
				"exchangeRate": b.ExchangeRate.String(),
				"txHash":       strings.ToLower(lg.TxHash.Hex()),
			},
		})
		r.publishAll(streams.Event{Type: "pool.updated", Payload: map[string]any{"reason": "withdraw"}})
		return nil
	}
	return nil
}

func (r *Reconciler) handleExecutorEvent(ctx context.Context, lg types.Log) error {
	abi := contracts.LiquidationExecutorABI

	if planOpen, ok := abi.Events["PlanOpened"]; ok && lg.Topics[0] == planOpen.ID {
		return r.onPlanOpened(ctx, lg)
	}
	if step, ok := abi.Events["StepExecuted"]; ok && lg.Topics[0] == step.ID {
		return r.onStepExecuted(ctx, lg)
	}
	if planFinal, ok := abi.Events["PlanFinalized"]; ok && lg.Topics[0] == planFinal.ID {
		return r.onPlanFinalized(ctx, lg)
	}
	return nil
}

func (r *Reconciler) onPlanOpened(ctx context.Context, lg types.Log) error {
	abi := contracts.LiquidationExecutorABI
	type body struct {
		OutstandingDebt   *big.Int
		OpsFlatFeeAtomic  *big.Int
		OpsResidualPctBps *big.Int
		CreatedAt         *big.Int
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "PlanOpened", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	borrower := common.BytesToAddress(lg.Topics[2][12:]).Hex()
	if r.liquidation != nil {
		_ = r.liquidation.RecordPlanOpened(ctx, liquidation.PlanOpenedEvent{
			LoanID:            strings.ToLower(loanID),
			BorrowerAddress:   strings.ToLower(borrower),
			OutstandingDebt:   b.OutstandingDebt.String(),
			OpsFlatFeeAtomic:  b.OpsFlatFeeAtomic.String(),
			OpsResidualPctBps: b.OpsResidualPctBps.Int64(),
			TxHash:            lg.TxHash.Hex(),
			BlockNumber:       lg.BlockNumber,
		})
	}
	return r.loans.AppendEvent(ctx, loanID, "PlanOpened", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"borrower":          strings.ToLower(borrower),
		"outstandingDebt":   b.OutstandingDebt.String(),
		"opsFlatFee":        b.OpsFlatFeeAtomic.String(),
		"opsResidualPctBps": b.OpsResidualPctBps.String(),
	})
}

func (r *Reconciler) onStepExecuted(ctx context.Context, lg types.Log) error {
	abi := contracts.LiquidationExecutorABI
	type body struct {
		StepType       uint8
		ConditionId    [32]byte
		Amount         *big.Int
		ActualRecovery *big.Int
		State          uint8
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "StepExecuted", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	stepIdx := new(big.Int).SetBytes(lg.Topics[2][:]).Int64()
	conditionHex := "0x" + common.Bytes2Hex(b.ConditionId[:])
	if r.liquidation != nil {
		_ = r.liquidation.RecordStepExecuted(ctx, liquidation.StepExecutedEvent{
			LoanID:               strings.ToLower(loanID),
			StepIdx:              stepIdx,
			StepType:             b.StepType,
			ConditionID:          conditionHex,
			AmountAtomic:         b.Amount.String(),
			ActualRecoveryAtomic: b.ActualRecovery.String(),
			State:                b.State,
			TxHash:               lg.TxHash.Hex(),
			BlockNumber:          lg.BlockNumber,
		})
	}
	return r.loans.AppendEvent(ctx, loanID, "StepExecuted", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"stepIdx":        stepIdx,
		"stepType":       b.StepType,
		"conditionId":    conditionHex,
		"amount":         money.FromBigInt(b.Amount).AtomicString(),
		"actualRecovery": money.FromBigInt(b.ActualRecovery).AtomicString(),
		"state":          b.State,
	})
}

func (r *Reconciler) onPlanFinalized(ctx context.Context, lg types.Log) error {
	abi := contracts.LiquidationExecutorABI
	type body struct {
		TotalRecovered    *big.Int
		OpsFeeCharged     *big.Int
		SurplusToBorrower *big.Int
		LenderHaircut     *big.Int
		BadDebt           bool
	}
	var b body
	if err := abi.UnpackIntoInterface(&b, "PlanFinalized", lg.Data); err != nil {
		return err
	}
	loanID := lg.Topics[1].Hex()
	if r.liquidation != nil {
		_ = r.liquidation.RecordPlanFinalized(ctx, liquidation.PlanFinalizedEvent{
			LoanID:               strings.ToLower(loanID),
			TotalRecoveredAtomic: b.TotalRecovered.String(),
			OpsFeeAtomic:         b.OpsFeeCharged.String(),
			SurplusAtomic:        b.SurplusToBorrower.String(),
			LenderHaircutAtomic:  b.LenderHaircut.String(),
			BadDebt:              b.BadDebt,
			TxHash:               lg.TxHash.Hex(),
			BlockNumber:          lg.BlockNumber,
		})
	}
	return r.loans.AppendEvent(ctx, loanID, "PlanFinalized", lg.BlockNumber, lg.TxHash.Hex(), int(lg.Index), loans.EventPayload{
		"totalRecovered":    b.TotalRecovered.String(),
		"opsFeeCharged":     b.OpsFeeCharged.String(),
		"surplusToBorrower": b.SurplusToBorrower.String(),
		"lenderHaircut":     b.LenderHaircut.String(),
		"badDebt":           b.BadDebt,
	})
}

// ─────────  helpers  ─────────

func ptrStr(s string) *string { return &s }

var _ = errors.New
