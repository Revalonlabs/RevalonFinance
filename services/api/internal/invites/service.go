package invites

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/google/uuid"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/faucet"
)

// AllowlistGate reads and updates the on-chain beta borrower allowlist.
type AllowlistGate interface {
	IsBorrowerAllowlisted(ctx context.Context, wallet string) (bool, error)
	AddToAllowlist(ctx context.Context, wallet string) (txHash string, err error)
}

// ChainAllowlist uses the deployer hot wallet (BETA_OPS_ROLE on PolicyRegistry).
type ChainAllowlist struct {
	Chain  *contracts.Client
	Wallet *faucet.Wallet
}

func (c *ChainAllowlist) IsBorrowerAllowlisted(ctx context.Context, wallet string) (bool, error) {
	if c == nil || c.Chain == nil {
		return false, errors.New("allowlist reader not configured")
	}
	if !common.IsHexAddress(wallet) {
		return false, errors.New("invalid wallet")
	}
	return c.Chain.IsBorrowerAllowlisted(ctx, common.HexToAddress(wallet))
}

func (c *ChainAllowlist) AddToAllowlist(ctx context.Context, wallet string) (string, error) {
	if c == nil || c.Wallet == nil || c.Chain == nil {
		return "", errors.New("allowlist writer not configured")
	}
	addr := common.HexToAddress(wallet)
	hash, err := c.Wallet.SendCall(ctx, c.Chain.PolicyRegistry, contracts.PolicyRegistryABI, "addToAllowlist", addr)
	if err != nil {
		return "", err
	}
	return hash.Hex(), nil
}

type Service struct {
	store         *Store
	secret        string
	ttl           time.Duration
	chain         AllowlistGate
	codeTTL       time.Duration
	mailer        InviteMailer
	adminWallets  map[string]struct{}
}

func NewService(store *Store, signingSecret string, chain AllowlistGate, mailer InviteMailer) *Service {
	return &Service{
		store:   store,
		secret:  signingSecret,
		chain:   chain,
		ttl:     30 * 24 * time.Hour,
		codeTTL: 14 * 24 * time.Hour,
		mailer:  mailer,
	}
}

// SetCodeTTL overrides how long freshly minted invite codes stay redeemable.
// Non-positive values are ignored so callers can pass config blindly.
func (s *Service) SetCodeTTL(d time.Duration) {
	if d > 0 {
		s.codeTTL = d
	}
}

// SetAdminWallets mirrors ADMIN_WALLET_ADDRESSES — ops wallets skip invite
// redemption for app access (same as the /admin route guard).
func (s *Service) SetAdminWallets(addrs []string) {
	m := make(map[string]struct{}, len(addrs))
	for _, a := range addrs {
		a = strings.ToLower(strings.TrimSpace(a))
		if a != "" {
			m[a] = struct{}{}
		}
	}
	s.adminWallets = m
}

func (s *Service) isAdminWallet(wallet string) bool {
	if s.adminWallets == nil {
		return false
	}
	_, ok := s.adminWallets[strings.ToLower(strings.TrimSpace(wallet))]
	return ok
}

// MailerEnabled reports whether invite emails can be sent (Resend configured).
func (s *Service) MailerEnabled() bool { return s.mailer != nil }

type InviteMailer interface {
	SendInvite(ctx context.Context, email, inviteCode string) error
}

type CreateInput struct {
	Email          string `json:"email"`
	InvitedBy      string `json:"invitedBy"`
	AllowedAddress string `json:"allowedAddress,omitempty"`
	InviteCode     string `json:"inviteCode,omitempty"`
}

// Create mints one invite. Email is OPTIONAL: pass an email to deliver the
// code via Resend, or leave it blank to mint a code-only invite you can share
// over DM / Twitter / WhatsApp. Email delivery never fails the mint — the
// invite is persisted regardless and the result reports the email outcome.
func (s *Service) Create(ctx context.Context, in CreateInput) (*Record, error) {
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if email != "" && !strings.Contains(email, "@") {
		return nil, errors.New("invalid email")
	}
	inviter := strings.ToLower(strings.TrimSpace(in.InvitedBy))
	if !common.IsHexAddress(inviter) {
		return nil, errors.New("invalid inviter wallet")
	}
	allowed := strings.ToLower(strings.TrimSpace(in.AllowedAddress))
	if allowed != "" && !common.IsHexAddress(allowed) {
		return nil, errors.New("invalid allowed address")
	}
	code := strings.ToUpper(strings.TrimSpace(in.InviteCode))
	if code == "" {
		var err error
		code, err = randomInviteCode()
		if err != nil {
			return nil, err
		}
	}
	if len(code) < 6 || len(code) > 16 {
		return nil, errors.New("invite code length must be 6-16")
	}
	rec := &Record{
		ID:             uuid.NewString(),
		Email:          email,
		InviteCode:     code,
		InvitedBy:      inviter,
		AllowedAddress: allowed,
		ExpiresAt:      time.Now().Add(s.codeTTL),
		CreatedAt:      time.Now(),
	}
	if err := s.store.Create(ctx, rec); err != nil {
		return nil, err
	}
	// Best-effort delivery. The code already lives in the DB and is shareable
	// by link/copy, so a transient email failure must not lose the invite.
	if email != "" && s.mailer != nil {
		emailed := false
		if err := s.mailer.SendInvite(ctx, rec.Email, rec.InviteCode); err != nil {
			rec.EmailError = err.Error()
		} else {
			emailed = true
		}
		rec.Emailed = &emailed
	}
	return rec, nil
}

// CreateBulk mints `count` code-only invites in one shot (no email). Handy for
// seeding a batch of codes to drop into a Notion / spreadsheet / group chat.
func (s *Service) CreateBulk(ctx context.Context, count int, invitedBy string) ([]*Record, error) {
	if count < 1 {
		count = 1
	}
	if count > 50 {
		return nil, errors.New("max 50 invites per batch")
	}
	out := make([]*Record, 0, count)
	for i := 0; i < count; i++ {
		rec, err := s.Create(ctx, CreateInput{InvitedBy: invitedBy})
		if err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, nil
}

// Resend re-delivers an existing, still-redeemable invite to an email address.
func (s *Service) Resend(ctx context.Context, code, email string) error {
	if s.mailer == nil {
		return errors.New("email delivery not configured")
	}
	email = strings.ToLower(strings.TrimSpace(email))
	if email == "" || !strings.Contains(email, "@") {
		return errors.New("invalid email")
	}
	code = strings.ToUpper(strings.TrimSpace(code))
	rec, err := s.store.GetByCode(ctx, code)
	if err != nil {
		return err
	}
	if rec == nil {
		return errors.New("invite not found")
	}
	if rec.Used {
		return errors.New("invite already used")
	}
	if time.Now().After(rec.ExpiresAt) {
		return errors.New("invite expired")
	}
	return s.mailer.SendInvite(ctx, email, rec.InviteCode)
}

type RedeemInput struct {
	Code          string `json:"code"`
	WalletAddress string `json:"walletAddress"`
}

type RedeemResult struct {
	BetaAccessToken string `json:"betaAccessToken"`
	WalletAddress   string `json:"walletAddress"`
	OnchainTxHash   string `json:"onchainTxHash,omitempty"`
}

func (s *Service) Redeem(ctx context.Context, in RedeemInput) (*RedeemResult, error) {
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	wallet := strings.ToLower(strings.TrimSpace(in.WalletAddress))
	if code == "" || !common.IsHexAddress(wallet) {
		return nil, errors.New("invalid redeem payload")
	}
	rec, err := s.store.GetByCode(ctx, code)
	if err != nil {
		return nil, err
	}
	if rec == nil {
		return nil, errors.New("invite not found")
	}
	if rec.Used {
		return nil, errors.New("invite already used")
	}
	if time.Now().After(rec.ExpiresAt) {
		return nil, errors.New("invite expired")
	}
	if rec.AllowedAddress != "" && !strings.EqualFold(rec.AllowedAddress, wallet) {
		return nil, errors.New("wallet does not match invite")
	}

	if s.chain == nil {
		return nil, errors.New("beta access is temporarily unavailable — try again in a few minutes")
	}
	txHash, err := s.chain.AddToAllowlist(ctx, wallet)
	if err != nil {
		return nil, fmt.Errorf("on-chain allowlist: %w", err)
	}
	if err := s.store.MarkUsed(ctx, code, wallet); err != nil {
		return nil, err
	}
	token, err := SignBetaToken(s.secret, wallet, s.ttl)
	if err != nil {
		return nil, err
	}
	return &RedeemResult{
		BetaAccessToken: token,
		WalletAddress:   wallet,
		OnchainTxHash:   txHash,
	}, nil
}

// RestoreAccess re-issues a beta access token for a wallet that already
// redeemed an invite (Postgres) or is on the chain borrower allowlist.
// Does not consume a new invite code — use after logout, expired token, or
// cleared browser storage.
func (s *Service) RestoreAccess(ctx context.Context, wallet string) (*RedeemResult, error) {
	wallet = strings.ToLower(strings.TrimSpace(wallet))
	if !common.IsHexAddress(wallet) {
		return nil, errors.New("invalid wallet address")
	}

	if s.isAdminWallet(wallet) {
		token, err := SignBetaToken(s.secret, wallet, s.ttl)
		if err != nil {
			return nil, err
		}
		return &RedeemResult{
			BetaAccessToken: token,
			WalletAddress:   wallet,
		}, nil
	}

	listed := false
	var err error
	if s.chain != nil {
		listed, err = s.chain.IsBorrowerAllowlisted(ctx, wallet)
		if err != nil {
			return nil, fmt.Errorf("allowlist read: %w", err)
		}
	}

	redeemed := false
	if s.store != nil {
		redeemed, err = s.store.HasRedeemedInviteForWallet(ctx, wallet)
		if err != nil {
			return nil, err
		}
	}

	if !listed && !redeemed {
		return nil, errors.New("wallet has not redeemed an invite")
	}

	if !listed && redeemed && s.chain != nil {
		if _, err := s.chain.AddToAllowlist(ctx, wallet); err != nil {
			return nil, fmt.Errorf("allowlist repair: %w", err)
		}
	}

	token, err := SignBetaToken(s.secret, wallet, s.ttl)
	if err != nil {
		return nil, err
	}
	return &RedeemResult{
		BetaAccessToken: token,
		WalletAddress:   wallet,
	}, nil
}

// EnsureBorrowerAllowlisted guarantees the wallet can call openLoan on-chain.
// App beta access and faucet onboarding do NOT add borrowers to the chain
// allowlist — only invite redeem (or this repair path) does.
func (s *Service) EnsureBorrowerAllowlisted(ctx context.Context, wallet string) error {
	wallet = strings.ToLower(strings.TrimSpace(wallet))
	if !common.IsHexAddress(wallet) {
		return errors.New("invalid wallet address")
	}
	if s.chain == nil {
		return errors.New("borrowing is temporarily unavailable — try again in a few minutes")
	}
	listed, err := s.chain.IsBorrowerAllowlisted(ctx, wallet)
	if err != nil {
		return fmt.Errorf("allowlist read: %w", err)
	}
	if listed {
		return nil
	}
	if s.store == nil {
		return errors.New("borrower not allowlisted")
	}
	redeemed, err := s.store.HasRedeemedInviteForWallet(ctx, wallet)
	if err != nil {
		return err
	}
	if !redeemed {
		return errors.New("redeem your invite code at /beta with this wallet before borrowing")
	}
	if _, err := s.chain.AddToAllowlist(ctx, wallet); err != nil {
		return fmt.Errorf("allowlist repair failed: %w", err)
	}
	return nil
}

func (s *Service) VerifyAccessToken(token string) (*BetaClaims, error) {
	return VerifyBetaToken(s.secret, token)
}

// SyncRedeemedBorrowers backfills on-chain allowlist entries for every wallet
// that already redeemed an invite in Postgres. Repairs prod drift where app
// access worked but addToAllowlist never ran (deployer key missing on API).
func (s *Service) SyncRedeemedBorrowers(ctx context.Context) (int, error) {
	if s.chain == nil || s.store == nil {
		return 0, nil
	}
	wallets, err := s.store.ListRedeemedWallets(ctx)
	if err != nil {
		return 0, err
	}
	synced := 0
	for _, wallet := range wallets {
		listed, err := s.chain.IsBorrowerAllowlisted(ctx, wallet)
		if err != nil {
			return synced, err
		}
		if listed {
			continue
		}
		if _, err := s.chain.AddToAllowlist(ctx, wallet); err != nil {
			return synced, fmt.Errorf("allowlist backfill for %s: %w", wallet, err)
		}
		synced++
	}
	return synced, nil
}

func randomInviteCode() (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	out := make([]byte, 8)
	for i := range b {
		out[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(out), nil
}
