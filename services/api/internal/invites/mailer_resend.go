package invites

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type ResendMailer struct {
	apiKey  string
	from    string
	baseURL string
	client  *http.Client
}

func NewResendMailer(apiKey, from, baseURL string) (*ResendMailer, error) {
	apiKey = strings.TrimSpace(apiKey)
	from = strings.TrimSpace(from)
	if apiKey == "" {
		return nil, errors.New("resend api key not configured")
	}
	if from == "" {
		return nil, errors.New("resend from email not configured")
	}
	return &ResendMailer{
		apiKey:  apiKey,
		from:    from,
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		client:  &http.Client{Timeout: 10 * time.Second},
	}, nil
}

func (m *ResendMailer) SendInvite(ctx context.Context, email, inviteCode string) error {
	if m == nil {
		return errors.New("resend mailer not configured")
	}
	email = strings.TrimSpace(email)
	inviteCode = strings.ToUpper(strings.TrimSpace(inviteCode))
	if email == "" || inviteCode == "" {
		return errors.New("missing invite email payload")
	}

	redeemURL := ""
	if m.baseURL != "" {
		redeemURL = fmt.Sprintf("%s/beta?code=%s", m.baseURL, url.QueryEscape(inviteCode))
	}

	text := inviteText(inviteCode, redeemURL)

	body := map[string]any{
		"from":    m.from,
		"to":      []string{email},
		"subject": "Your Revalon private beta invite",
		"text":    text,
		"html":    inviteHTML(inviteCode, redeemURL),
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+m.apiKey)
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("resend send failed with status %d", resp.StatusCode)
	}
	return nil
}

// inviteText is the plain-text fallback for clients that do not render HTML.
func inviteText(code, redeemURL string) string {
	var b strings.Builder
	b.WriteString("You're invited to the Revalon Finance private beta on Polygon Amoy.\n\n")
	b.WriteString("Invite code: ")
	b.WriteString(code)
	b.WriteString("\n\n")
	if redeemURL != "" {
		b.WriteString("Redeem: ")
		b.WriteString(redeemURL)
		b.WriteString("\n\n")
	}
	b.WriteString("Getting started:\n")
	b.WriteString("1. Open the link above\n")
	b.WriteString("2. Sign in with email or Google (recommended) — gasless txs on Amoy\n")
	b.WriteString("3. Or connect MetaMask — approve the switch to Polygon Amoy testnet\n")
	b.WriteString("4. Enter your invite code to unlock the app\n\n")
	b.WriteString("Good to know: single-use code · gasless transactions on email/Google sign-up · external wallets need test POL from the in-app Faucet\n\n")
	b.WriteString("Revalon Finance — Floor-aware lending\n")
	return b.String()
}

// inviteHTML renders a minimal, brand-aligned invite email. Kept inline (no
// templates) so the mailer stays a single self-contained file.
func inviteHTML(code, redeemURL string) string {
	safeCode := template.HTMLEscapeString(code)
	cta := ""
	if redeemURL != "" {
		safeURL := template.HTMLEscapeString(redeemURL)
		cta = fmt.Sprintf(
			`<table role="presentation" width="100%%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:4px 0 0;">
<a href="%s" style="display:inline-block;background:#0f0e0c;color:#faf6f0;text-decoration:none;font-weight:600;font-size:15px;padding:14px 28px;border-radius:12px;">Redeem invite &rarr;</a>
</td></tr></table>`,
			safeURL,
		)
	}

	instructions := inviteInstructionsHTML()

	return fmt.Sprintf(`<!doctype html><html><body style="margin:0;background:#faf6f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#faf6f0;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#fffdf9;border:1px solid #ece5da;border-radius:20px;overflow:hidden;">
<tr><td style="padding:32px 32px 0;">
<p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:#0f9d6b;">Private beta</p>
<h1 style="margin:0 0 12px;font-size:24px;font-weight:700;line-height:1.25;color:#1a1715;">You&rsquo;re invited to Revalon</h1>
<p style="margin:0;font-size:15px;line-height:1.6;color:#6b6157;">Borrow USDC against Polymarket positions on Polygon Amoy. Your invite unlocks the closed beta.</p>
</td></tr>
<tr><td style="padding:24px 32px 0;">
<p style="margin:0 0 8px;font-size:11px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#9a9088;">Your invite code</p>
<div style="font-family:'SF Mono',ui-monospace,Menlo,Consolas,monospace;font-size:24px;font-weight:700;letter-spacing:5px;color:#1a1715;background:#f5efe6;border:1px solid #ece5da;border-radius:12px;padding:16px 12px;text-align:center;">%s</div>
</td></tr>
<tr><td style="padding:24px 32px 0;">%s</td></tr>
<tr><td style="padding:24px 32px 32px;">%s</td></tr>
</table>
<p style="margin:20px 0 0;font-size:11px;color:#b0a89e;">Revalon Finance &middot; Floor-aware lending</p>
</td></tr></table></body></html>`, safeCode, cta, instructions)
}

// inviteInstructionsHTML is the structured onboarding block below the CTA.
func inviteInstructionsHTML() string {
	step := func(num, title, body string) string {
		return fmt.Sprintf(`<tr>
<td valign="top" width="28" style="padding:0 12px 16px 0;">
<div style="width:24px;height:24px;line-height:24px;border-radius:999px;background:#0f9d6b;color:#fff;font-size:12px;font-weight:700;text-align:center;">%s</div>
</td>
<td valign="top" style="padding:0 0 16px;">
<p style="margin:0 0 4px;font-size:14px;font-weight:600;line-height:1.4;color:#1a1715;">%s</p>
<p style="margin:0;font-size:13px;line-height:1.55;color:#6b6157;">%s</p>
</td>
</tr>`, num, title, body)
	}

	steps := step("1", "Open your invite link", "Tap <strong>Redeem invite</strong> above — your code is pre-filled.")
	steps += step("2", "Sign in with email or Google", "<strong>Recommended.</strong> Gasless txs on Amoy — no extension.")
	steps += step("3", "Enter your code &amp; unlock", "Confirm the invite code, then explore borrow, earn, and the testnet faucet.")

	pathCard := func(badge, badgeBg, badgeColor, title, body string) string {
		return fmt.Sprintf(`<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="margin:0 0 10px;background:#fff;border:1px solid #ece5da;border-radius:12px;">
<tr><td style="padding:14px 16px;">
<p style="margin:0 0 6px;"><span style="display:inline-block;font-size:10px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:%s;background:%s;padding:3px 8px;border-radius:999px;">%s</span></p>
<p style="margin:0 0 4px;font-size:14px;font-weight:600;line-height:1.4;color:#1a1715;">%s</p>
<p style="margin:0;font-size:13px;line-height:1.55;color:#6b6157;">%s</p>
</td></tr></table>`,
			badgeColor, badgeBg, badge, title, body)
	}

	recommended := pathCard(
		"Recommended",
		"#e6f7f0", "#0f7a52",
		"Email or Google",
		"Gasless on Amoy. No MetaMask required.",
	)
	wallet := pathCard(
		"Also works",
		"#f5efe6", "#6b6157",
		"MetaMask or another wallet",
		"Approve the switch to <strong>Polygon Amoy testnet</strong> when prompted. You&rsquo;ll need test POL — claim it from the in-app Faucet.",
	)

	footnote := `<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="margin-top:4px;background:#f5efe6;border:1px solid #ece5da;border-radius:10px;">
<tr><td style="padding:12px 14px;">
<p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#9a9088;">Good to know</p>
<ul style="margin:0;padding:0 0 0 18px;color:#6b6157;font-size:12px;line-height:1.6;">
<li style="margin:0 0 4px;">Single-use code — tied to the first wallet that redeems</li>
<li style="margin:0;">Gasless txs on email or Google sign-up</li>
</ul>
</td></tr></table>`

	return fmt.Sprintf(`<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#faf6f0;border:1px solid #ece5da;border-radius:14px;">
<tr><td style="padding:18px 16px 8px;">
<p style="margin:0 0 14px;font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#9a9088;">How to get started</p>
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0">%s</table>
<p style="margin:8px 0 10px;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#9a9088;">Sign-in options</p>
%s
%s
%s
</td></tr></table>`, steps, recommended, wallet, footnote)
}
