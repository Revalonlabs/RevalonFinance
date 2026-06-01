package invites

import (
	"strings"
	"testing"
)

func TestInviteHTML_containsOnboardingGuidance(t *testing.T) {
	html := inviteHTML("REVALON8", "https://app.revalonlabs.xyz/beta?code=REVALON8")
	for _, want := range []string{
		"REVALON8",
		"email or Google",
		"Polygon Amoy",
		"MetaMask",
		"Redeem invite",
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
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("inviteText missing %q", want)
		}
	}
}
