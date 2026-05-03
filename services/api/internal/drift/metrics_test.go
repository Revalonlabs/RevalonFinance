package drift

import (
	"strings"
	"testing"
	"time"

	"github.com/shopspring/decimal"
)

// TestDrift_RedAlert_ResidualDecay mirrors the Grvt-style scenario from the
// spec: massive YES drift + residual decay + volume collapse → red.
func TestDrift_RedAlert_ResidualDecay(t *testing.T) {
	state := DriftState{
		BaselineProb:          decimal.NewFromFloat(0.50),
		CurrentProb:           decimal.NewFromFloat(0.96),
		PriorProb:             decimal.NewFromFloat(0.80),
		PriorCheckAt:          time.Now().Add(-2 * time.Hour),
		LastCheckedAt:         time.Now(),
		BaselineResidualValue: 1_000_000_000,
		CurrentResidualValue:  80_000_000,
		BaselineVolume24h:     5_000_000_000_000,
		CurrentVolume24h:      200_000_000_000,
	}
	m := ComputeDriftMetrics(state)
	if m.AlertLevel != AlertRed {
		t.Fatalf("expected red, got %s (triggers=%v)", m.AlertLevel, m.Triggers)
	}
	if !containsPrefix(m.Triggers, "residual_value_") {
		t.Fatalf("expected residual_value_* trigger, got %v", m.Triggers)
	}
	if !containsPrefix(m.Triggers, "volume_collapse_") {
		t.Fatalf("expected volume_collapse_* trigger, got %v", m.Triggers)
	}
}

// TestDrift_YellowAlert_HighVelocity — moderate drift, high velocity only.
func TestDrift_YellowAlert_HighVelocity(t *testing.T) {
	now := time.Now()
	state := DriftState{
		BaselineProb:          decimal.NewFromFloat(0.50),
		CurrentProb:           decimal.NewFromFloat(0.60),
		PriorProb:             decimal.NewFromFloat(0.55),
		PriorCheckAt:          now.Add(-10 * time.Minute),
		LastCheckedAt:         now,
		BaselineResidualValue: 1_000_000_000,
		CurrentResidualValue:  850_000_000,
		BaselineVolume24h:     1_000_000_000_000,
		CurrentVolume24h:      900_000_000_000,
	}
	m := ComputeDriftMetrics(state)
	if m.AlertLevel != AlertYellow {
		t.Fatalf("expected yellow, got %s (triggers=%v abs=%d)", m.AlertLevel, m.Triggers, m.AbsoluteDriftBPS)
	}
	if !containsExact(m.Triggers, "high_velocity") {
		t.Fatalf("expected high_velocity trigger, got %v", m.Triggers)
	}
}

// TestDrift_NoAlert_StableMarket — drift, velocity, decay, and volume all
// well below thresholds.
//
// NB: 1% prob change in 5 min produces velocity = 1200 bps/hour, which would
// trip yellow. We use a slow-moving market (0.5% over 1 hour = 50 bps/hour)
// to model a genuinely calm period.
func TestDrift_NoAlert_StableMarket(t *testing.T) {
	now := time.Now()
	state := DriftState{
		BaselineProb:          decimal.NewFromFloat(0.55),
		CurrentProb:           decimal.NewFromFloat(0.555),
		PriorProb:             decimal.NewFromFloat(0.55),
		PriorCheckAt:          now.Add(-1 * time.Hour),
		LastCheckedAt:         now,
		BaselineResidualValue: 500_000_000,
		CurrentResidualValue:  490_000_000,
		BaselineVolume24h:     2_000_000_000_000,
		CurrentVolume24h:      1_900_000_000_000,
	}
	m := ComputeDriftMetrics(state)
	if m.AlertLevel != AlertNone {
		t.Fatalf("expected none, got %s (triggers=%v vel=%s)", m.AlertLevel, m.Triggers, m.VelocityBPSPerHour.String())
	}
	if len(m.Triggers) != 0 {
		t.Fatalf("expected zero triggers, got %v", m.Triggers)
	}
}

// TestDrift_OrangeAlert_AbsoluteDrift — absolute drift between 35% and 45%.
func TestDrift_OrangeAlert_AbsoluteDrift(t *testing.T) {
	now := time.Now()
	state := DriftState{
		BaselineProb:          decimal.NewFromFloat(0.40),
		CurrentProb:           decimal.NewFromFloat(0.78), // 38% drift, in orange band
		PriorProb:             decimal.NewFromFloat(0.78),
		PriorCheckAt:          now.Add(-1 * time.Hour),
		LastCheckedAt:         now,
		BaselineResidualValue: 1_000_000_000,
		CurrentResidualValue:  750_000_000,
		BaselineVolume24h:     1_000_000_000_000,
		CurrentVolume24h:      900_000_000_000,
	}
	m := ComputeDriftMetrics(state)
	if m.AlertLevel != AlertOrange {
		t.Fatalf("expected orange, got %s (abs=%d)", m.AlertLevel, m.AbsoluteDriftBPS)
	}
}

// TestDrift_DirectionStable — direction must read 'stable' below 100bps.
func TestDrift_DirectionStable(t *testing.T) {
	state := DriftState{
		BaselineProb: decimal.NewFromFloat(0.50),
		CurrentProb:  decimal.NewFromFloat(0.505),
	}
	m := ComputeDriftMetrics(state)
	if m.Direction != "stable" {
		t.Fatalf("expected stable direction, got %s", m.Direction)
	}
}

// helpers

func containsExact(in []string, want string) bool {
	for _, s := range in {
		if s == want {
			return true
		}
	}
	return false
}

func containsPrefix(in []string, prefix string) bool {
	for _, s := range in {
		if strings.HasPrefix(s, prefix) {
			return true
		}
	}
	return false
}
