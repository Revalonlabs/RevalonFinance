package invites

import (
	"context"
	"strings"
	"testing"
)

type stubMailer struct {
	calls int
	err   error
}

func (m *stubMailer) SendInvite(_ context.Context, _, _ string) error {
	m.calls++
	return m.err
}

func TestMailerEnabled(t *testing.T) {
	if NewService(nil, "s", nil, nil).MailerEnabled() {
		t.Fatal("MailerEnabled should be false with no mailer")
	}
	if !NewService(nil, "s", nil, &stubMailer{}).MailerEnabled() {
		t.Fatal("MailerEnabled should be true when a mailer is configured")
	}
}

func TestCreate_RejectsInvalidInviter(t *testing.T) {
	svc := NewService(nil, "secret", nil, nil)
	// Empty / non-hex inviter is rejected before the store is touched, so a nil
	// store is safe here.
	if _, err := svc.Create(context.Background(), CreateInput{InvitedBy: "not-an-address"}); err == nil {
		t.Fatal("expected invalid inviter to be rejected")
	}
}

func TestCreate_RejectsInvalidEmail(t *testing.T) {
	svc := NewService(nil, "secret", nil, nil)
	_, err := svc.Create(context.Background(), CreateInput{
		Email:     "no-at-sign",
		InvitedBy: "0x69b54db3f0e80ece0a73ca253da47a550054c497",
	})
	if err == nil || !strings.Contains(err.Error(), "email") {
		t.Fatalf("expected invalid email error, got %v", err)
	}
}

func TestCreateBulk_RejectsOversizedBatch(t *testing.T) {
	svc := NewService(nil, "secret", nil, nil)
	if _, err := svc.CreateBulk(context.Background(), 51, "0x69b54db3f0e80ece0a73ca253da47a550054c497"); err == nil {
		t.Fatal("expected >50 batch to be rejected")
	}
}

func TestResend_RequiresMailer(t *testing.T) {
	svc := NewService(nil, "secret", nil, nil)
	if err := svc.Resend(context.Background(), "CODE12", "x@example.com"); err == nil {
		t.Fatal("expected resend without a mailer to fail")
	}
}

func TestResend_RejectsInvalidEmail(t *testing.T) {
	svc := NewService(nil, "secret", nil, &stubMailer{})
	// Invalid email is rejected before the store lookup, so nil store is fine.
	if err := svc.Resend(context.Background(), "CODE12", "no-at-sign"); err == nil {
		t.Fatal("expected invalid email to be rejected")
	}
}

func TestRestoreAccess_AdminWallet(t *testing.T) {
	svc := NewService(nil, "secret", nil, nil)
	svc.SetAdminWallets([]string{"0x69b54db3f0e80ece0a73ca253da47a550054c497"})
	res, err := svc.RestoreAccess(context.Background(), "0x69B54DB3F0E80ECE0A73CA253DA47A550054C497")
	if err != nil {
		t.Fatalf("RestoreAccess admin: %v", err)
	}
	if res.BetaAccessToken == "" {
		t.Fatal("expected beta token for admin wallet")
	}
}

func TestRestoreAccess_FromChainAllowlist(t *testing.T) {
	gate := &stubAllowlistGate{listed: map[string]bool{
		"0x0a199d426936f49050e14966582083453dee8ed5": true,
	}}
	svc := NewService(nil, "secret", gate, nil)
	res, err := svc.RestoreAccess(context.Background(), "0x0A199d426936f49050e14966582083453dee8ed5")
	if err != nil {
		t.Fatalf("RestoreAccess: %v", err)
	}
	if res.BetaAccessToken == "" {
		t.Fatal("expected beta token")
	}
	if res.WalletAddress != "0x0a199d426936f49050e14966582083453dee8ed5" {
		t.Fatalf("wallet = %q", res.WalletAddress)
	}
}

func TestRestoreAccess_RejectsUnknownWallet(t *testing.T) {
	svc := NewService(nil, "secret", &stubAllowlistGate{listed: map[string]bool{}}, nil)
	if _, err := svc.RestoreAccess(context.Background(), "0x69b54db3f0e80ece0a73ca253da47a550054c497"); err == nil {
		t.Fatal("expected unknown wallet to be rejected")
	}
}

func TestEnsureBorrowerAllowlisted_AlreadyListed(t *testing.T) {
	gate := &stubAllowlistGate{listed: map[string]bool{
		"0x0a199d426936f49050e14966582083453dee8ed5": true,
	}}
	svc := NewService(nil, "secret", gate, nil)
	if err := svc.EnsureBorrowerAllowlisted(context.Background(), "0x0A199d426936f49050e14966582083453dee8ed5"); err != nil {
		t.Fatalf("expected already-listed wallet to pass, got %v", err)
	}
	if gate.addCalls != 0 {
		t.Fatalf("expected no addToAllowlist calls, got %d", gate.addCalls)
	}
}

type stubAllowlistGate struct {
	listed   map[string]bool
	addCalls int
}

func (s *stubAllowlistGate) IsBorrowerAllowlisted(_ context.Context, wallet string) (bool, error) {
	return s.listed[strings.ToLower(wallet)], nil
}

func (s *stubAllowlistGate) AddToAllowlist(_ context.Context, wallet string) (string, error) {
	s.addCalls++
	s.listed[strings.ToLower(wallet)] = true
	return "0xabc", nil
}

func TestRandomInviteCode_ShapeAndAlphabet(t *testing.T) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	seen := map[string]struct{}{}
	for i := 0; i < 200; i++ {
		code, err := randomInviteCode()
		if err != nil {
			t.Fatalf("randomInviteCode: %v", err)
		}
		if len(code) != 8 {
			t.Fatalf("code %q length = %d, want 8", code, len(code))
		}
		for _, r := range code {
			if !strings.ContainsRune(alphabet, r) {
				t.Fatalf("code %q contains char outside the unambiguous alphabet", code)
			}
		}
		seen[code] = struct{}{}
	}
	// 200 8-char codes from a 32-symbol alphabet should essentially never collide.
	if len(seen) < 195 {
		t.Fatalf("unexpectedly many collisions: %d unique of 200", len(seen))
	}
}
