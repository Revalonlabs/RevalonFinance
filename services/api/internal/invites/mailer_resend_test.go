package invites

import (
	"strings"
	"testing"
)

func TestInviteHTML_containsOnboardingGuidance(t *testing.T) {
	html := inviteHTML("REVALON8", "https://app.revalonlabs.xyz/beta?code=REVALON8")
	for _, want := range []string{
		"REVALON8",
		"Email or Google",
		"Polygon Amoy",
		"MetaMask",
		"Gasless txs",
		"Redeem invite",
		"How to get started",
		"Sign-in options",
		"Good to know",
	} {
		if !strings.Contains(html, want) {
			t.Fatalf("inviteHTML missing %q", want)
		}
	}
}

func TestInviteText_containsOnboardingGuidance(t *testing.T) {
	text := inviteText("REVALON8", "https://app.revalonlabs.xyz/beta?code=REVALON8")
	for _, want := range []string{
		"REVALON8",
		"email or Google",
		"Polygon Amoy",
		"MetaMask",
		"gasless txs",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("inviteText missing %q", want)
		}
	}
}
