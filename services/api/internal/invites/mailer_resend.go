package invites

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
)

type ResendMailer struct {
	apiKey string
	from   string
	client *http.Client
}

func NewResendMailer(apiKey, from string) (*ResendMailer, error) {
	apiKey = strings.TrimSpace(apiKey)
	from = strings.TrimSpace(from)
	if apiKey == "" {
		return nil, errors.New("resend api key not configured")
	}
	if from == "" {
		return nil, errors.New("resend from email not configured")
	}
	return &ResendMailer{
		apiKey: apiKey,
		from:   from,
		client: &http.Client{Timeout: 10 * time.Second},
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
	body := map[string]any{
		"from":    m.from,
		"to":      []string{email},
		"subject": "Your Revalon private beta invite",
		"text": fmt.Sprintf(
			"Welcome to Revalon private beta.\n\nYour invite code: %s\n\nRedeem it on the beta access page to unlock your wallet.",
			inviteCode,
		),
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
