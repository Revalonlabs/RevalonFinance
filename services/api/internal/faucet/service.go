package faucet

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/markets"
)

// Repository is the persistence surface the service uses. Implemented by *Repo
// against pgx; stubbed in unit tests to avoid a live Postgres.
type Repository interface {
	LastByWallet(ctx context.Context, addr string) (*ClaimRow, error)
	Insert(ctx context.Context, p InsertParams) (int64, error)
	CountAllSuccessful(ctx context.Context) (int64, error)
	CountUniqueWallets(ctx context.Context) (int64, error)
}

// MarketLister abstracts the markets store so tests don't need a live DB. The
// production *markets.Store satisfies this via duck typing.
type MarketLister interface {
	ListActive(ctx context.Context, source string) ([]*markets.Market, error)
}

// ChainOps is the subset of *Wallet the service needs. Letting the service
// depend on this interface keeps wallet's transaction logic testable in
// isolation while letting tests inject a fully synchronous fake.
type ChainOps interface {
	Address() common.Address
	BalanceOf(ctx context.Context, addr common.Address) (*big.Int, error)
	ERC20BalanceOf(ctx context.Context, token, addr common.Address) (*big.Int, error)
	MintERC20(ctx context.Context, token, to common.Address, amount *big.Int) (common.Hash, error)
	SendNative(ctx context.Context, to common.Address, wei *big.Int) (common.Hash, error)
}

// Service drives the testnet faucet end-to-end.
type Service struct {
	log     *zap.Logger
	redis   *redis.Client
	repo    Repository
	markets MarketLister
	wallet  ChainOps

	pusdAddr common.Address
	usdcAddr common.Address

	amounts         claimAmounts
	cooldownSecs    int64
	polDripDisabled bool

	now nowFn
}

// Config bundles the runtime knobs the service needs at construction time.
type Config struct {
	PusdAddress     string
	UsdcAddress     string
	PusdAtomic      string
	UsdcAtomic      string
	CtfYesAtomic    string
	CtfNoAtomic     string
	PolDripWei      string
	PolMinTopupWei  string
	CooldownSeconds int64
	PolDripDisabled bool
}

// NewService constructs a fully wired faucet service. Returns an error if the
// configured token addresses are not valid hex addresses.
func NewService(log *zap.Logger, rdb *redis.Client, repo Repository, mk MarketLister, w ChainOps, cfg Config) (*Service, error) {
	if w == nil {
		return nil, errors.New("faucet: wallet required")
	}
	if !common.IsHexAddress(cfg.PusdAddress) {
		return nil, fmt.Errorf("faucet: invalid pUSD address %q", cfg.PusdAddress)
	}
	if !common.IsHexAddress(cfg.UsdcAddress) {
		return nil, fmt.Errorf("faucet: invalid USDC address %q", cfg.UsdcAddress)
	}
	cooldown := cfg.CooldownSeconds
	if cooldown <= 0 {
		cooldown = 24 * 60 * 60
	}
	return &Service{
		log:      log,
		redis:    rdb,
		repo:     repo,
		markets:  mk,
		wallet:   w,
		pusdAddr: common.HexToAddress(cfg.PusdAddress),
		usdcAddr: common.HexToAddress(cfg.UsdcAddress),
		amounts: claimAmounts{
			pUSD:        safeBig(cfg.PusdAtomic),
			usdc:        safeBig(cfg.UsdcAtomic),
			ctfYes:      safeBig(cfg.CtfYesAtomic),
			ctfNo:       safeBig(cfg.CtfNoAtomic),
			polDrip:     safeBig(cfg.PolDripWei),
			polMinTopup: safeBig(cfg.PolMinTopupWei),
		},
		cooldownSecs:    cooldown,
		polDripDisabled: cfg.PolDripDisabled,
		now:             defaultNow,
	}, nil
}

// PusdAddress / UsdcAddress are surfaced for the status endpoint + tests.
func (s *Service) PusdAddress() common.Address { return s.pusdAddr }
func (s *Service) UsdcAddress() common.Address { return s.usdcAddr }

// CtfDripAmounts returns the per-side amount the frontend should pass when it
// calls mintTestPositions with the user's signer.
func (s *Service) CtfDripAmounts() (yes, no *big.Int) {
	return new(big.Int).Set(s.amounts.ctfYes), new(big.Int).Set(s.amounts.ctfNo)
}

// CooldownSeconds returns the configured per-wallet claim cooldown.
func (s *Service) CooldownSeconds() int64 { return s.cooldownSecs }

// ─── Status ────────────────────────────────────────────────────────────

// Status returns balances + cooldown + market list for `addr`. Safe to call
// without authentication.
func (s *Service) Status(ctx context.Context, addr string, requestIP string) (*StatusResponse, error) {
	addr = strings.ToLower(addr)
	if !common.IsHexAddress(addr) {
		return nil, errors.New("faucet: invalid address")
	}
	user := common.HexToAddress(addr)

	resp := &StatusResponse{
		Address:    addr,
		Enabled:    true,
		GasCovered: !s.polDripDisabled,
	}

	// Balances — best-effort, faucet status should never 500 the page.
	if bal, err := s.wallet.BalanceOf(ctx, user); err == nil {
		resp.BalancePolWei = bal.String()
	} else {
		resp.BalancePolWei = "0"
	}
	if bal, err := s.wallet.ERC20BalanceOf(ctx, s.pusdAddr, user); err == nil {
		resp.BalancePusdAtomic = bal.String()
	} else {
		resp.BalancePusdAtomic = "0"
	}
	if bal, err := s.wallet.ERC20BalanceOf(ctx, s.usdcAddr, user); err == nil {
		resp.BalanceUsdcAtomic = bal.String()
	} else {
		resp.BalanceUsdcAtomic = "0"
	}

	// Markets.
	yesAmt := s.amounts.ctfYes.String()
	noAmt := s.amounts.ctfNo.String()
	if mm, err := s.markets.ListActive(ctx, "polymarket"); err == nil {
		for _, m := range mm {
			resp.Markets = append(resp.Markets, MarketStatus{
				ConditionID: m.ConditionID,
				Title:       m.Title,
				YesTokenID:  m.YesTokenID,
				NoTokenID:   m.NoTokenID,
				YesAtomic:   yesAmt,
				NoAtomic:    noAmt,
			})
		}
	}

	// Cooldown — prefer Redis (authoritative), fall back to DB if Redis is down.
	if last, err := s.repo.LastByWallet(ctx, addr); err == nil && last != nil {
		resp.LastClaimTs = last.ClaimedAt.Unix()
		until := last.ClaimedAt.Add(cooldownTTL(s.cooldownSecs))
		if remain := until.Sub(s.now()); remain > 0 {
			resp.CooldownUntil = until.Unix()
			resp.CooldownSeconds = int64(remain.Seconds())
		}
	}
	if s.redis != nil {
		// Redis TTL beats DB if both present (Redis may have been reset on key drop).
		if ttl, err := s.redis.TTL(ctx, walletCooldownKey(addr)).Result(); err == nil && ttl > 0 {
			resp.CooldownSeconds = int64(ttl.Seconds())
			resp.CooldownUntil = s.now().Add(ttl).Unix()
		}
	}
	_ = requestIP // reserved for IP-based metrics; rate-limit applied during Claim.
	return resp, nil
}

// ─── Claim ─────────────────────────────────────────────────────────────

// ClaimError surfaces a structured failure to the HTTP handler.
type ClaimError struct {
	Code    string
	Message string
	Status  int
}

func (e *ClaimError) Error() string { return e.Code + ": " + e.Message }

var (
	ErrCooldown    = &ClaimError{Code: "cooldown", Message: "faucet on cooldown for this wallet", Status: 429}
	ErrCooldownIP  = &ClaimError{Code: "cooldown_ip", Message: "faucet on cooldown for this IP", Status: 429}
	ErrInvalidAddr = &ClaimError{Code: "invalid_address", Message: "invalid wallet address", Status: 400}
	ErrFaucetEmpty = &ClaimError{Code: "faucet_empty", Message: "deployer wallet has no POL — try again later", Status: 503}
)

// Claim drips pUSD, USDC and (optionally) POL to `addr`. The CTF mint is
// intentionally left to the frontend (the user signs mintTestPositions with
// their own wallet using the POL we just dripped).
//
// Cooldown is enforced both via Redis (atomic SET NX EX) and via the DB row
// (defence-in-depth — Redis is wiped on dev restarts).
func (s *Service) Claim(ctx context.Context, addr string, requestIP string) (*ClaimReceipt, error) {
	addr = strings.ToLower(addr)
	if !common.IsHexAddress(addr) {
		return nil, ErrInvalidAddr
	}
	user := common.HexToAddress(addr)

	// 1. DB-side cooldown — cheap and authoritative across restarts.
	if last, err := s.repo.LastByWallet(ctx, addr); err == nil && last != nil {
		until := last.ClaimedAt.Add(cooldownTTL(s.cooldownSecs))
		if until.After(s.now()) {
			return nil, ErrCooldown
		}
	}

	// 2. Redis cooldown gate — atomic SETNX. Stops two concurrent claims racing.
	if s.redis != nil {
		ok, err := s.redis.SetNX(ctx, walletCooldownKey(addr), "1", cooldownTTL(s.cooldownSecs)).Result()
		if err == nil && !ok {
			return nil, ErrCooldown
		}
		if requestIP != "" {
			// IP-side cooldown is shorter and per-IP — we use 1h to allow shared NAT.
			ipOK, err := s.redis.SetNX(ctx, ipCooldownKey(requestIP), "1", time.Hour).Result()
			if err == nil && !ipOK {
				// release the wallet key so a legit retry from the same wallet works.
				_ = s.redis.Del(ctx, walletCooldownKey(addr)).Err()
				return nil, ErrCooldownIP
			}
		}
	}

	// 3. Mint pUSD + USDC (owner-only — credited directly to the user).
	pCtx, cancel := txnDeadline(ctx)
	defer cancel()

	var txHashes []string

	pusdHash, err := s.wallet.MintERC20(pCtx, s.pusdAddr, user, s.amounts.pUSD)
	if err != nil {
		s.releaseRedis(ctx, addr, requestIP)
		return nil, &ClaimError{Code: "mint_pusd_failed", Message: err.Error(), Status: 502}
	}
	txHashes = append(txHashes, pusdHash.Hex())

	usdcHash, err := s.wallet.MintERC20(pCtx, s.usdcAddr, user, s.amounts.usdc)
	if err != nil {
		s.recordFailure(ctx, addr, requestIP, txHashes, err)
		return nil, &ClaimError{Code: "mint_usdc_failed", Message: err.Error(), Status: 502}
	}
	txHashes = append(txHashes, usdcHash.Hex())

	// 4. POL drip — only if recipient is below the top-up threshold AND deployer can fund it.
	polWei := "0"
	polDripped := false
	polSkipReason := ""
	if s.polDripDisabled {
		polSkipReason = "disabled"
	} else if s.amounts.polDrip.Sign() <= 0 {
		polSkipReason = "empty"
	} else if s.amounts.polMinTopup.Sign() > 0 {
		if cur, err := s.wallet.BalanceOf(pCtx, user); err == nil && cur.Cmp(s.amounts.polMinTopup) >= 0 {
			polSkipReason = "already_sufficient"
		}
	}
	if polSkipReason == "" {
		deployerBal, err := s.wallet.BalanceOf(pCtx, s.wallet.Address())
		if err != nil {
			polSkipReason = "deployer_low"
			s.log.Warn("faucet: deployer balance read failed", zap.Error(err))
		} else {
			reserve := new(big.Int).Mul(s.amounts.polDrip, big.NewInt(5))
			if deployerBal.Cmp(reserve) < 0 {
				polSkipReason = "deployer_low"
				s.log.Warn("faucet: deployer POL too low — skipping drip",
					zap.String("balance_wei", deployerBal.String()),
					zap.String("wanted_drip_wei", s.amounts.polDrip.String()))
			} else {
				polHash, err := s.wallet.SendNative(pCtx, user, s.amounts.polDrip)
				if err != nil {
					polSkipReason = "send_failed"
					s.log.Warn("faucet: POL drip failed", zap.Error(err))
				} else {
					txHashes = append(txHashes, polHash.Hex())
					polWei = s.amounts.polDrip.String()
					polDripped = true
				}
			}
		}
	}

	// 5. Markets credited via this claim — recorded so the UI can show
	// "claimed positions for X markets" in the success state. We do NOT mint
	// here; the frontend executes mintTestPositions per-market with the user's
	// signer and the POL we just dripped.
	var marketIDs []string
	if mm, err := s.markets.ListActive(ctx, "polymarket"); err == nil {
		for _, m := range mm {
			marketIDs = append(marketIDs, m.ConditionID)
		}
	}

	now := s.now()
	if _, err := s.repo.Insert(ctx, InsertParams{
		Wallet:        addr,
		IP:            requestIP,
		PusdAtomic:    s.amounts.pUSD.String(),
		UsdcAtomic:    s.amounts.usdc.String(),
		PolWei:        polWei,
		MarketsMinted: marketIDs,
		TxHashes:      txHashes,
		Success:       true,
	}); err != nil {
		s.log.Error("faucet: persist claim", zap.Error(err))
	}

	return &ClaimReceipt{
		Address:       addr,
		TxHashes:      txHashes,
		PusdAtomic:    s.amounts.pUSD.String(),
		UsdcAtomic:    s.amounts.usdc.String(),
		PolWei:        polWei,
		PolDripped:    polDripped,
		PolSkipReason: polSkipReason,
		MarketsCount:  len(marketIDs),
		ClaimedAt:     now.Unix(),
		NextClaimAt:   now.Add(cooldownTTL(s.cooldownSecs)).Unix(),
	}, nil
}

// releaseRedis is called when a tx fails before any state changed on-chain so
// the user can immediately retry without waiting 24h.
func (s *Service) releaseRedis(ctx context.Context, addr, ip string) {
	if s.redis == nil {
		return
	}
	_ = s.redis.Del(ctx, walletCooldownKey(addr)).Err()
	if ip != "" {
		_ = s.redis.Del(ctx, ipCooldownKey(ip)).Err()
	}
}

// recordFailure persists a partial-success claim row + audit event so we can
// debug failed claims later.
func (s *Service) recordFailure(ctx context.Context, addr, ip string, txHashes []string, err error) {
	if _, ierr := s.repo.Insert(ctx, InsertParams{
		Wallet:       addr,
		IP:           ip,
		PusdAtomic:   "0",
		UsdcAtomic:   "0",
		PolWei:       "0",
		TxHashes:     txHashes,
		Success:      false,
		ErrorMessage: err.Error(),
	}); ierr != nil {
		s.log.Warn("faucet: persist failure", zap.Error(ierr))
	}
}

// Markets returns the same allowlisted set the status endpoint serves but
// without any of the wallet-specific fields. Used by the public
// /api/v1/faucet/markets endpoint.
func (s *Service) Markets(ctx context.Context) ([]MarketStatus, error) {
	yesAmt := s.amounts.ctfYes.String()
	noAmt := s.amounts.ctfNo.String()
	mm, err := s.markets.ListActive(ctx, "polymarket")
	if err != nil {
		return nil, err
	}
	out := make([]MarketStatus, 0, len(mm))
	for _, m := range mm {
		out = append(out, MarketStatus{
			ConditionID: m.ConditionID,
			Title:       m.Title,
			YesTokenID:  m.YesTokenID,
			NoTokenID:   m.NoTokenID,
			YesAtomic:   yesAmt,
			NoAtomic:    noAmt,
		})
	}
	return out, nil
}

// Metrics returns aggregate counters for the public investor dashboard.
type Metrics struct {
	TotalClaims    int64 `json:"totalClaims"`
	UniqueWallets  int64 `json:"uniqueWallets"`
	CooldownActive int64 `json:"cooldownActive"`
}

// MetricsSnapshot — cheap to call; safe to expose unauthenticated.
func (s *Service) MetricsSnapshot(ctx context.Context) (*Metrics, error) {
	total, err := s.repo.CountAllSuccessful(ctx)
	if err != nil {
		return nil, err
	}
	uniq, err := s.repo.CountUniqueWallets(ctx)
	if err != nil {
		return nil, err
	}
	return &Metrics{TotalClaims: total, UniqueWallets: uniq}, nil
}
