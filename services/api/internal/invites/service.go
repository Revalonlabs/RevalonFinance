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

// AllowlistWriter submits on-chain allowlist updates.
type AllowlistWriter interface {
	AddToAllowlist(ctx context.Context, wallet string) (txHash string, err error)
}

// ChainAllowlist uses the keeper/deployer hot wallet.
type ChainAllowlist struct {
	Chain  *contracts.Client
	Wallet *faucet.Wallet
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
	store   *Store
	secret  string
	ttl     time.Duration
	chain   AllowlistWriter
	codeTTL time.Duration
	mailer  InviteMailer
}

func NewService(store *Store, signingSecret string, chain AllowlistWriter, mailer InviteMailer) *Service {
	return &Service{
		store:   store,
		secret:  signingSecret,
		chain:   chain,
		ttl:     30 * 24 * time.Hour,
		codeTTL: 48 * time.Hour,
		mailer:  mailer,
	}
}

type InviteMailer interface {
	SendInvite(ctx context.Context, email, inviteCode string) error
}

type CreateInput struct {
	Email          string `json:"email"`
	InvitedBy      string `json:"invitedBy"`
	AllowedAddress string `json:"allowedAddress,omitempty"`
	InviteCode     string `json:"inviteCode,omitempty"`
}

func (s *Service) Create(ctx context.Context, in CreateInput) (*Record, error) {
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if email == "" || !strings.Contains(email, "@") {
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
	if s.mailer != nil {
		if err := s.mailer.SendInvite(ctx, rec.Email, rec.InviteCode); err != nil {
			return nil, err
		}
	}
	return rec, nil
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

	var txHash string
	if s.chain != nil {
		txHash, err = s.chain.AddToAllowlist(ctx, wallet)
		if err != nil {
			return nil, fmt.Errorf("on-chain allowlist: %w", err)
		}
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

func (s *Service) VerifyAccessToken(token string) (*BetaClaims, error) {
	return VerifyBetaToken(s.secret, token)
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
