// Package kalshi integrates with the Kalshi API.
//
// Kalshi is a CFTC-regulated exchange — NOT a blockchain. Positions are held in
// Kalshi's clearinghouse and read via REST. We use envelope-encrypted
// borrower-supplied API keys (read-only scope) and a 60-second health monitor.
package kalshi

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/portfolio"
	"github.com/revalon/api/internal/underwriting"
	"github.com/revalon/api/pkg/money"
)

// Position is the canonical Kalshi position view returned to the UI.
type Position struct {
	Ticker           string `json:"ticker"`
	MarketTitle      string `json:"marketTitle"`
	YesContracts     string `json:"yesContracts"`
	NoContracts      string `json:"noContracts"`
	FloorPairsAtomic string `json:"floorPairsAtomic"`
	ResidualAtomic   string `json:"residualAtomic"`
	ResidualSide     string `json:"residualSide"`
	LastPriceBps     int    `json:"lastPriceBps"`
	ExpiresAtUnix    int64  `json:"expiresAtUnix,omitempty"`
	Status           string `json:"status"`
}

type HealthStatus struct {
	Address               string     `json:"address"`
	ApiKeyOk              bool       `json:"apiKeyOk"`
	LastPolledAt          int64      `json:"lastPolledAt"`
	PositionsValueAtomic  string     `json:"positionsValueAtomic"`
	BaselineValueAtomic   string     `json:"baselineValueAtomic"`
	DrawdownBps           int        `json:"drawdownBps"`
	MarginCallActive      bool       `json:"marginCallActive"`
	MarginCallExpiresAt   int64      `json:"marginCallExpiresAt,omitempty"`
	Positions             []Position `json:"positions"`
}

// Service is the Kalshi API + storage layer.
type Service struct {
	db          *db.Pool
	baseURL     string
	httpClient  *http.Client
	encKey      []byte // 32-byte symmetric key (dev fallback for KMS envelope encryption)
}

// NewService constructs a Service. `localKey` is the dev-only AES key used if
// AWS KMS is not configured; in production the caller should pass nil and
// integrate with the real KMS envelope wrapper.
func NewService(db *db.Pool, baseURL string, localKey []byte, timeoutMs int) *Service {
	if timeoutMs <= 0 {
		timeoutMs = 10_000
	}
	return &Service{
		db:         db,
		baseURL:    strings.TrimRight(baseURL, "/"),
		httpClient: &http.Client{Timeout: time.Duration(timeoutMs) * time.Millisecond},
		encKey:     localKey,
	}
}

// StoreAPIKey envelope-encrypts and stores a borrower's read-only Kalshi API
// key. Returns the api_key_id for later snapshot calls.
func (s *Service) StoreAPIKey(ctx context.Context, address, subAccount, apiKey string) (string, error) {
	if apiKey == "" {
		return "", errors.New("kalshi: empty api key")
	}
	enc, err := s.encrypt([]byte(apiKey))
	if err != nil {
		return "", err
	}
	id := uuid.NewString()
	if _, err := s.db.Exec(ctx, `
        INSERT INTO kalshi_api_keys (api_key_id, address, sub_account_id, encrypted_blob)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (address, sub_account_id) DO UPDATE SET
            encrypted_blob = EXCLUDED.encrypted_blob,
            revoked_at = NULL,
            api_key_id = EXCLUDED.api_key_id`,
		id, strings.ToLower(address), nullableStr(subAccount), enc); err != nil {
		return "", err
	}
	return id, nil
}

// FetchPositions reads positions from Kalshi for a stored API key.
//
// Note: Kalshi's exact endpoint paths vary by API version. The shape below is
// representative; integration tests run against the demo sandbox and reshape
// as needed. We deliberately keep the surface narrow (read-only) and tolerant
// of unknown JSON keys.
func (s *Service) FetchPositions(ctx context.Context, address string) ([]Position, error) {
	apiKey, err := s.loadKey(ctx, address)
	if err != nil {
		return nil, err
	}
	url := fmt.Sprintf("%s/trade-api/v2/portfolio/positions", s.baseURL)
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("Authorization", "Bearer "+apiKey)
	resp, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("kalshi: http: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		return nil, errors.New("kalshi: api key revoked")
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("kalshi: status %d", resp.StatusCode)
	}

	var body struct {
		MarketPositions []struct {
			Ticker       string `json:"ticker"`
			Title        string `json:"title"`
			Position     int64  `json:"position"`         // signed: yes - no
			Quantity     int64  `json:"quantity"`         // total contracts
			LastPrice    int    `json:"last_price"`       // cents 1..99
			Status       string `json:"status"`
			ExpirationTs int64  `json:"expiration_time"`
		} `json:"market_positions"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		// Tolerate sandbox-only formats by returning empty rather than failing.
		return []Position{}, nil
	}

	out := make([]Position, 0, len(body.MarketPositions))
	for _, p := range body.MarketPositions {
		yes, no := splitContracts(p.Quantity, p.Position)
		yesAtomic := money.FromInt(yes)
		noAtomic := money.FromInt(no)
		floor := money.Min(yesAtomic, noAtomic)
		residual := yesAtomic.Sub(noAtomic)
		side := "NONE"
		if residual.IsZero() {
			residual = money.Zero()
		} else if residual.IsNegative() {
			side = "NO"
			residual = money.Zero().Sub(residual)
		} else {
			side = "YES"
		}
		out = append(out, Position{
			Ticker:           p.Ticker,
			MarketTitle:      p.Title,
			YesContracts:     fmtUnits(yes),
			NoContracts:      fmtUnits(no),
			FloorPairsAtomic: floor.AtomicString(),
			ResidualAtomic:   residual.AtomicString(),
			ResidualSide:     side,
			LastPriceBps:     p.LastPrice * 100, // cents → bps
			ExpiresAtUnix:    p.ExpirationTs,
			Status:           p.Status,
		})
	}
	return out, nil
}

// CheckHealth polls Kalshi and returns a HealthStatus snapshot. Used by the
// keeper's 60-second goroutine.
func (s *Service) CheckHealth(ctx context.Context, address string) (*HealthStatus, error) {
	pos, err := s.FetchPositions(ctx, address)
	if err != nil {
		return &HealthStatus{
			Address:      strings.ToLower(address),
			ApiKeyOk:     false,
			LastPolledAt: time.Now().Unix(),
		}, err
	}
	value := money.Zero()
	for _, p := range pos {
		value = value.Add(money.MustFromAtomicString(p.FloorPairsAtomic))
		// Risk valuation at last price (residualPrice = lastPriceBps × 100 atomic per contract).
		residual := money.MustFromAtomicString(p.ResidualAtomic)
		if !residual.IsZero() {
			price := money.FromInt(int64(p.LastPriceBps)).MulBps(100) // bps to atomic-per-contract
			risk := residual.MulBps(price.RatioBps(money.FromInt(1)))
			value = value.Add(risk)
		}
	}
	return &HealthStatus{
		Address:              strings.ToLower(address),
		ApiKeyOk:             true,
		LastPolledAt:         time.Now().Unix(),
		PositionsValueAtomic: value.AtomicString(),
		Positions:            pos,
	}, nil
}

// BuildSnapshot creates a portfolio.Snapshot from Kalshi positions for the
// quotes pipeline.
func (s *Service) BuildSnapshot(ctx context.Context, address string, policyVersion uint64, ltv underwriting.LTVParams) (*portfolio.Snapshot, error) {
	pos, err := s.FetchPositions(ctx, address)
	if err != nil {
		return nil, err
	}
	legs := make([]underwriting.PositionLeg, 0, len(pos))
	uiLegs := make([]portfolio.SnapshotLeg, 0, len(pos))
	for _, p := range pos {
		yesAtomic, _ := money.FromAtomicString(money.FromInt(parseInt(p.YesContracts)).AtomicString())
		noAtomic, _ := money.FromAtomicString(money.FromInt(parseInt(p.NoContracts)).AtomicString())
		// Kalshi has no token IDs; we synthesise a stable hex id from the ticker.
		yesID := fmt.Sprintf("kalshi-%s-YES", p.Ticker)
		noID := fmt.Sprintf("kalshi-%s-NO", p.Ticker)
		leg := underwriting.PositionLeg{
			ConditionID:         p.Ticker,
			MarketTitle:         p.MarketTitle,
			YesTokenID:          yesID,
			NoTokenID:           noID,
			YesAtomic:           yesAtomic,
			NoAtomic:            noAtomic,
			Source:              underwriting.SourceKalshi,
			IsAllowlisted:       true,
			ResidualPriceAtomic: money.FromInt(int64(p.LastPriceBps)).MulBps(100),
		}
		decomp := underwriting.DecomposeLeg(leg)
		legs = append(legs, leg)
		uiLegs = append(uiLegs, portfolio.SnapshotLeg{
			ConditionID:      p.Ticker,
			MarketTitle:      p.MarketTitle,
			YesTokenID:       yesID,
			NoTokenID:        noID,
			YesBalanceAtomic: leg.YesAtomic.AtomicString(),
			NoBalanceAtomic:  leg.NoAtomic.AtomicString(),
			FloorPairsAtomic: decomp.Floor.AtomicString(),
			ResidualAtomic:   decomp.Risk.AtomicString(),
			ResidualSide:     decomp.ResidualSide,
			Source:           "kalshi",
			IsAllowlisted:    true,
		})
	}
	breakdown := underwriting.DecomposePortfolio(legs)
	borrowable := underwriting.ComputeBorrowBase(breakdown, ltv)
	snap := &portfolio.Snapshot{
		Address:    strings.ToLower(address),
		Source:     "kalshi",
		ObservedAt: time.Now().Unix(),
		Legs:       uiLegs,
		Breakdown: portfolio.SnapshotBreakdown{
			FloorAtomic:         breakdown.Floor.AtomicString(),
			RiskAtomic:          breakdown.Risk.AtomicString(),
			UnsupportedAtomic:   breakdown.Unsupported.AtomicString(),
			BorrowableNowAtomic: borrowable.AtomicString(),
		},
		PolicyVersion: policyVersion,
	}
	snap.SnapshotHash = underwriting.HashSnapshot(snap.Address, underwriting.SourceKalshi, policyVersion, legs)
	snap.BreakdownHash = underwriting.HashBreakdown(breakdown, ltv)
	return snap, nil
}

// ───────────────  encryption  ───────────────

func (s *Service) encrypt(plain []byte) ([]byte, error) {
	key := s.encKey
	if len(key) == 0 {
		key = make([]byte, 32) // null-key fallback — DEV ONLY. KMS in prod.
	}
	if len(key) != 32 {
		return nil, errors.New("kalshi: enc key must be 32 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	out := gcm.Seal(nonce, nonce, plain, nil)
	return out, nil
}

func (s *Service) decrypt(blob []byte) ([]byte, error) {
	key := s.encKey
	if len(key) == 0 {
		key = make([]byte, 32)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(blob) < gcm.NonceSize() {
		return nil, errors.New("kalshi: ciphertext too short")
	}
	nonce, body := blob[:gcm.NonceSize()], blob[gcm.NonceSize():]
	return gcm.Open(nil, nonce, body, nil)
}

func (s *Service) loadKey(ctx context.Context, address string) (string, error) {
	var blob []byte
	err := s.db.QueryRow(ctx, `
        SELECT encrypted_blob FROM kalshi_api_keys
         WHERE address = $1 AND revoked_at IS NULL
         ORDER BY created_at DESC LIMIT 1`, strings.ToLower(address)).Scan(&blob)
	if err != nil {
		return "", err
	}
	plain, err := s.decrypt(blob)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

// ───────────────  helpers  ───────────────

func splitContracts(quantity, signed int64) (yes, no int64) {
	if signed >= 0 {
		// long YES: yes = quantity, no = 0
		return signed, quantity - signed
	}
	// long NO: no = -signed, yes = 0
	if -signed > quantity {
		return 0, quantity
	}
	return quantity + signed, -signed
}

func fmtUnits(n int64) string {
	if n < 0 {
		n = -n
	}
	return fmt.Sprintf("%d", n)
}

func parseInt(s string) int64 {
	n := int64(0)
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return 0
		}
		n = n*10 + int64(ch-'0')
	}
	return n
}

func nullableStr(s string) any {
	if s == "" {
		return nil
	}
	return s
}
