package monitoring

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"go.uber.org/zap"
)

// Alerter sends operational alerts (Slack-compatible webhook).
type Alerter struct {
	webhookURL string
	log        *zap.Logger
	client     *http.Client
}

func NewAlerter(webhookURL string, log *zap.Logger) *Alerter {
	return &Alerter{
		webhookURL: strings.TrimSpace(webhookURL),
		log:        log,
		client:     &http.Client{Timeout: 8 * time.Second},
	}
}

func (a *Alerter) Notify(ctx context.Context, severity, title, body string) {
	if a == nil || a.webhookURL == "" {
		if a != nil && a.log != nil {
			a.log.Warn("monitoring alert (webhook unset)", zap.String("severity", severity), zap.String("title", title), zap.String("body", body))
		}
		return
	}
	payload := map[string]any{
		"text": fmt.Sprintf("*[%s]* %s\n%s", severity, title, body),
	}
	raw, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.webhookURL, bytes.NewReader(raw))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := a.client.Do(req)
	if err != nil {
		a.log.Warn("alert webhook failed", zap.Error(err))
		return
	}
	_ = resp.Body.Close()
}
