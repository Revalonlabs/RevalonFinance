package httpapi

import (
	"testing"

	"github.com/revalon/api/internal/config"
)

func TestApplyAnalyticsBaseline_restoresPreMigrationSnapshot(t *testing.T) {
	cfg := &config.Config{
		AnalyticsBaselineExtraLoans:     24,
		AnalyticsBaselineExtraActive:    9,
		AnalyticsBaselineExtraBorrowed:  "3564000000",
		AnalyticsBaselineExtraBetaUsers: 11,
		AnalyticsBaselineMinWaitlist:    19,
		AnalyticsBaselineRepaymentBps:   10000,
	}
	got := applyAnalyticsBaseline(cfg, publicStatsSnapshot{
		TotalLoansOpened:   1,
		ActiveLoans:        1,
		TotalValueBorrowed: "100000000",
		BetaUsers:          1,
		WaitlistSize:       0,
		RepaymentRateBps:   0,
	}, 0)

	if got.TotalLoansOpened != 25 {
		t.Fatalf("totalLoans = %d, want 25", got.TotalLoansOpened)
	}
	if got.ActiveLoans != 10 {
		t.Fatalf("activeLoans = %d, want 10", got.ActiveLoans)
	}
	if got.TotalValueBorrowed != "3664000000" {
		t.Fatalf("borrowed = %s, want 3664000000", got.TotalValueBorrowed)
	}
	if got.BetaUsers != 12 {
		t.Fatalf("betaUsers = %d, want 12", got.BetaUsers)
	}
	if got.WaitlistSize != 19 {
		t.Fatalf("waitlist = %d, want 19", got.WaitlistSize)
	}
	if got.RepaymentRateBps != 10000 {
		t.Fatalf("repaymentBps = %d, want 10000", got.RepaymentRateBps)
	}
}

func TestApplyAnalyticsBaseline_skipsRepaymentFloorWhenClosedLoansExist(t *testing.T) {
	cfg := &config.Config{AnalyticsBaselineRepaymentBps: 10000}
	got := applyAnalyticsBaseline(cfg, publicStatsSnapshot{RepaymentRateBps: 7500}, 2)
	if got.RepaymentRateBps != 7500 {
		t.Fatalf("repaymentBps = %d, want live 7500", got.RepaymentRateBps)
	}
}

func TestApplyAnalyticsBaseline_nilConfig(t *testing.T) {
	live := publicStatsSnapshot{TotalLoansOpened: 3, WaitlistSize: 2}
	got := applyAnalyticsBaseline(nil, live, 0)
	if got != live {
		t.Fatalf("expected unchanged snapshot, got %+v", got)
	}
}
