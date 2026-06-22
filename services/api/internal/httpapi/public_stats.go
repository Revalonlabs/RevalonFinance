package httpapi

import (
	"github.com/revalon/api/internal/config"
	"github.com/revalon/api/pkg/money"
)

type publicStatsSnapshot struct {
	TotalLoansOpened   int64
	ActiveLoans        int64
	TotalValueBorrowed string
	BetaUsers          int64
	WaitlistSize       int64
	RepaymentRateBps   int64
}

// applyAnalyticsBaseline stacks pre-migration traction floors on live DB counts.
// See ANALYTICS_BASELINE_* env vars in config.
func applyAnalyticsBaseline(cfg *config.Config, live publicStatsSnapshot, totalClosed int64) publicStatsSnapshot {
	out := live
	if cfg == nil {
		return out
	}
	out.TotalLoansOpened += cfg.AnalyticsBaselineExtraLoans
	out.ActiveLoans += cfg.AnalyticsBaselineExtraActive
	out.BetaUsers += cfg.AnalyticsBaselineExtraBetaUsers
	if cfg.AnalyticsBaselineExtraBorrowed != "" {
		out.TotalValueBorrowed = money.MustFromAtomicString(out.TotalValueBorrowed).
			Add(money.MustFromAtomicString(cfg.AnalyticsBaselineExtraBorrowed)).AtomicString()
	}
	if cfg.AnalyticsBaselineMinWaitlist > out.WaitlistSize {
		out.WaitlistSize = cfg.AnalyticsBaselineMinWaitlist
	}
	if totalClosed == 0 && cfg.AnalyticsBaselineRepaymentBps > 0 {
		out.RepaymentRateBps = cfg.AnalyticsBaselineRepaymentBps
	}
	return out
}
