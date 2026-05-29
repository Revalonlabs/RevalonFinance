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

	text := fmt.Sprintf(
		"You're invited to the Revalon Finance private beta.\n\nInvite code: %s\n",
		inviteCode,
	)
	if redeemURL != "" {
		text += fmt.Sprintf("\nRedeem in one tap: %s\n", redeemURL)
	} else {
		text += "\nRedeem it on the beta access page to unlock your wallet.\n"
	}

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

// inviteHTML renders a minimal, brand-aligned invite email. Kept inline (no
// templates) so the mailer stays a single self-contained file.
func inviteHTML(code, redeemURL string) string {
	safeCode := template.HTMLEscapeString(code)
	cta := ""
	if redeemURL != "" {
		safeURL := template.HTMLEscapeString(redeemURL)
		cta = fmt.Sprintf(
			`<a href="%s" style="display:inline-block;background:#0f0e0c;color:#faf6f0;text-decoration:none;font-weight:600;font-size:15px;padding:13px 26px;border-radius:12px;">Redeem invite &rarr;</a>`,
			safeURL,
		)
	}
	return fmt.Sprintf(`<!doctype html><html><body style="margin:0;background:#faf6f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#faf6f0;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#fffdf9;border:1px solid #ece5da;border-radius:20px;padding:32px;">
<tr><td>
<p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:2px;text-transform:uppercase;color:#0f9d6b;">Private beta</p>
<h1 style="margin:0 0 12px;font-size:24px;font-weight:700;color:#1a1715;">You&rsquo;re invited to Revalon</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#6b6157;">Borrow USDC against your Polymarket positions without selling. Use the code below to unlock the closed beta on Polygon Amoy.</p>
<p style="margin:0 0 8px;font-size:11px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#9a9088;">Your invite code</p>
<div style="font-family:'SF Mono',ui-monospace,Menlo,Consolas,monospace;font-size:26px;font-weight:700;letter-spacing:6px;color:#1a1715;background:#f5efe6;border:1px solid #ece5da;border-radius:12px;padding:16px;text-align:center;">%s</div>
<div style="margin:24px 0 8px;">%s</div>
<p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#9a9088;">You&rsquo;ll need a connected wallet to redeem. The code is single-use and tied to the first wallet that claims it.</p>
</td></tr></table>
<p style="margin:20px 0 0;font-size:11px;color:#b0a89e;">Revalon Finance &middot; Floor-aware lending</p>
</td></tr></table></body></html>`, safeCode, cta)
}
