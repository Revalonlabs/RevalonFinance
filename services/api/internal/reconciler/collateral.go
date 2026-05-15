package reconciler

import (
	"context"

	"go.uber.org/zap"
)

// rehydrateLoansMissingCollateral backfills loan_collateral for loans indexed before
// quote hydration was wired (common after reconciler backfill fix).
func (r *Reconciler) rehydrateLoansMissingCollateral(ctx context.Context) error {
	ids, err := r.loans.ListLoansMissingCollateral(ctx, 10)
	if err != nil {
		return err
	}
	for _, loanID := range ids {
		rec, err := r.loans.Get(ctx, loanID)
		if err != nil {
			continue
		}
		quoteID := ""
		if rec.OpenedTxHash != nil && *rec.OpenedTxHash != "" {
			if id, err := r.loans.QuoteIDForOpenedTx(ctx, *rec.OpenedTxHash); err == nil {
				quoteID = id
			}
		}
		if quoteID == "" {
			continue
		}
		legs, hash, err := r.quotes.CollateralLegsForQuote(ctx, quoteID)
		if err != nil || len(legs) == 0 {
			r.log.Warn("rehydrate: collateral", zap.String("loanId", loanID), zap.Error(err))
			continue
		}
		if err := r.loans.UpsertCollateral(ctx, loanID, legs); err != nil {
			return err
		}
		_ = r.loans.UpdateCollateralHash(ctx, loanID, hash)
		r.log.Info("rehydrate: loan collateral", zap.String("loanId", loanID), zap.Int("legs", len(legs)))
	}
	return nil
}
