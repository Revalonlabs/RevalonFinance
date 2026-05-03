// Package drift implements the Resolution Probability Drift Monitor.
//
// ComputeDriftMetrics is a PURE function — no I/O, no clock besides the prior
// check timestamp passed in via DriftState. It is the only piece of logic
// that needs a hard correctness guarantee; everything else is plumbing.
package drift

import (
	"fmt"
	"time"

	"github.com/shopspring/decimal"
)

// Calibrated thresholds. Adjust ONLY when calibrating against real data.
const (
	YellowAbsoluteDriftBPS   = 2000
	YellowVelocityBPSPerHour = 500

	OrangeAbsoluteDriftBPS  = 3500
	OrangeResidualValuePct  = 0.40
	OrangeVolumeDecayPct    = 0.60
	OrangeXPlatformDeltaBPS = 1000

	RedAbsoluteDriftBPS      = 4500
	RedResidualValuePct      = 0.15
	RedVolumeDecayPct        = 0.80
	RedXPlatformBPS          = 2000
	RedVelocityWithXPlatform = 300
)

// AlertLevel constants for type-safety in callers / DB column writes.
const (
	AlertNone   = "none"
	AlertYellow = "yellow"
	AlertOrange = "orange"
	AlertRed    = "red"
)

// DriftState is the per-loan, per-condition snapshot used as input.
type DriftState struct {
	LoanID                string
	ConditionID           string
	BorrowerAddress       string

	BaselineProb          decimal.Decimal
	BaselineResidualValue int64
	BaselineVolume24h     int64
	BaselineXPlatformBPS  int64

	CurrentProb           decimal.Decimal
	CurrentResidualValue  int64
	CurrentVolume24h      int64
	CurrentXPlatformBPS   int64

	PriorProb             decimal.Decimal
	PriorCheckAt          time.Time
	LastCheckedAt         time.Time
	PriorAlertLevel       string
}

// DriftMetrics is the function's output, written to drift_states for telemetry.
type DriftMetrics struct {
	AbsoluteDriftBPS    int64
	Direction           string
	VelocityBPSPerHour  decimal.Decimal
	ResidualValuePct    decimal.Decimal
	VolumeDecayPct      decimal.Decimal
	XPlatformDeltaBPS   int64
	AlertLevel          string
	Triggers            []string
}

// ComputeDriftMetrics returns the drift signals + alert level for one state.
// PURE: no DB, no HTTP, no logging, no clock beyond the input timestamps.
func ComputeDriftMetrics(s DriftState) DriftMetrics {
	m := DriftMetrics{}

	// 1. Absolute drift.
	diff := s.CurrentProb.Sub(s.BaselineProb)
	m.AbsoluteDriftBPS = diff.Abs().Mul(decimal.NewFromInt(10_000)).IntPart()

	// 2. Direction (which side's residual is losing market value).
	switch {
	case m.AbsoluteDriftBPS < 100:
		m.Direction = "stable"
	case diff.IsPositive():
		m.Direction = "risk_increasing_no_worthless"
	default:
		m.Direction = "risk_increasing_yes_worthless"
	}

	// 3. Velocity (bps / hour) since prior check.
	hours := s.LastCheckedAt.Sub(s.PriorCheckAt).Hours()
	if hours > 0 && !s.PriorProb.IsZero() {
		probChange := s.CurrentProb.Sub(s.PriorProb).Abs()
		m.VelocityBPSPerHour = probChange.
			Mul(decimal.NewFromInt(10_000)).
			Div(decimal.NewFromFloat(hours))
	}

	// 4. Residual value pct of original (1.0 = no decay).
	if s.BaselineResidualValue > 0 {
		m.ResidualValuePct = decimal.NewFromInt(s.CurrentResidualValue).
			Div(decimal.NewFromInt(s.BaselineResidualValue))
	} else {
		m.ResidualValuePct = decimal.NewFromInt(1)
	}

	// 5. Volume decay pct.
	if s.BaselineVolume24h > 0 {
		dropped := s.BaselineVolume24h - s.CurrentVolume24h
		if dropped < 0 {
			dropped = 0
		}
		m.VolumeDecayPct = decimal.NewFromInt(dropped).
			Div(decimal.NewFromInt(s.BaselineVolume24h))
	}

	// 6. Cross-platform divergence growth.
	m.XPlatformDeltaBPS = s.CurrentXPlatformBPS - s.BaselineXPlatformBPS

	m.AlertLevel, m.Triggers = classifyAlertLevel(m)
	return m
}

func classifyAlertLevel(m DriftMetrics) (string, []string) {
	vel, _ := m.VelocityBPSPerHour.Float64()
	rvPct, _ := m.ResidualValuePct.Float64()
	volDecay, _ := m.VolumeDecayPct.Float64()

	// RED first.
	var redTriggers []string
	if m.AbsoluteDriftBPS >= RedAbsoluteDriftBPS {
		redTriggers = append(redTriggers, fmt.Sprintf("absolute_drift_%dbps", m.AbsoluteDriftBPS))
	}
	if rvPct > 0 && rvPct < RedResidualValuePct {
		redTriggers = append(redTriggers, fmt.Sprintf("residual_value_%.0fpct", rvPct*100))
	}
	if volDecay > RedVolumeDecayPct {
		redTriggers = append(redTriggers, fmt.Sprintf("volume_collapse_%.0fpct", volDecay*100))
	}
	if m.XPlatformDeltaBPS > RedXPlatformBPS && vel > RedVelocityWithXPlatform {
		redTriggers = append(redTriggers, "xplatform_plus_velocity_combined")
	}
	if len(redTriggers) > 0 {
		return AlertRed, redTriggers
	}

	// ORANGE.
	var orange []string
	if m.AbsoluteDriftBPS >= OrangeAbsoluteDriftBPS {
		orange = append(orange, "absolute_drift")
	}
	if rvPct > 0 && rvPct < OrangeResidualValuePct {
		orange = append(orange, "residual_decay")
	}
	if volDecay > OrangeVolumeDecayPct {
		orange = append(orange, "volume_collapse")
	}
	if m.XPlatformDeltaBPS > OrangeXPlatformDeltaBPS {
		orange = append(orange, "xplatform_divergence")
	}
	if len(orange) > 0 {
		return AlertOrange, orange
	}

	// YELLOW.
	var yellow []string
	if m.AbsoluteDriftBPS >= YellowAbsoluteDriftBPS {
		yellow = append(yellow, "absolute_drift")
	}
	if vel > float64(YellowVelocityBPSPerHour) {
		yellow = append(yellow, "high_velocity")
	}
	if len(yellow) > 0 {
		return AlertYellow, yellow
	}
	return AlertNone, nil
}
