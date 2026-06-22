// Package httpapi wires up the Gin router with every endpoint from system
// design §8.2.
package httpapi

import (
	"context"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/gin-contrib/cors"
	"github.com/gin-contrib/requestid"
	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/config"
	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/drift"
	"github.com/revalon/api/internal/faucet"
	"github.com/revalon/api/internal/invites"
	"github.com/revalon/api/internal/kalshi"
	"github.com/revalon/api/internal/lendingpool"
	"github.com/revalon/api/internal/liquidation"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/markets"
	"github.com/revalon/api/internal/middleware"
	"github.com/revalon/api/internal/portfolio"
	"github.com/revalon/api/internal/quotes"
	"github.com/revalon/api/internal/rpcproxy"
	"github.com/revalon/api/internal/streams"
	"github.com/revalon/api/internal/underwriting"
	"github.com/revalon/api/internal/userprofile"
	"github.com/revalon/api/pkg/httpx"
)

// Deps bundles every service for clean wiring.
type Deps struct {
	Cfg          *config.Config
	Log          *zap.Logger
	DB           *db.Pool
	Redis        *redis.Client
	Chain        *contracts.Client
	Markets      *markets.Store
	Portfolio    *portfolio.Service
	Quotes       *quotes.Service
	Loans        *loans.Store
	LendingPool  *lendingpool.Service
	Liquidation  *liquidation.Service
	Kalshi       *kalshi.Service
	PrivyAuth    *middleware.PrivyAuth
	PrivyDir     *middleware.PrivyDirectory
	RateLimiter  *middleware.RateLimiter
	Drift        *drift.Store
	FeatureStore *underwriting.FeatureStore
	Faucet       *faucet.Service
	// KeeperWallet is the hot wallet used by /admin/testnet/* endpoints to
	// drive the liquidation lifecycle from the UI. Loaded from
	// KEEPER_PRIVATE_KEY on startup; nil on mainnet (where the testnet
	// endpoints refuse to run anyway) or when the env var is unset.
	KeeperWallet *faucet.Wallet
	// Streams powers the SSE RealtimeProvider. Optional — if nil the
	// /streams/* routes are not registered.
	Streams      *streams.Hub
	UserProfiles *userprofile.Store
	Invites      *invites.Service
}

// PolicyProvider abstracts the async-cached policy fetch the API uses inside
// quote creation.
type PolicyProvider interface {
	GetPolicy(ctx context.Context) (*contracts.PolicyConfig, error)
}

type cachedPolicy struct {
	chain *contracts.Client
	val   *contracts.PolicyConfig
	at    time.Time
}

// SimplePolicyProvider — naive 30s TTL cache. Plenty for v1.
func NewPolicyProvider(c *contracts.Client) PolicyProvider {
	return &cachedPolicy{chain: c}
}

func (p *cachedPolicy) GetPolicy(ctx context.Context) (*contracts.PolicyConfig, error) {
	if p.val != nil && time.Since(p.at) < 30*time.Second {
		return p.val, nil
	}
	v, err := p.chain.FetchPolicy(ctx)
	if err != nil {
		if p.val != nil {
			return p.val, nil
		}
		return nil, err
	}
	p.val = v
	p.at = time.Now()
	return v, nil
}

// Build constructs the full Gin router.
func Build(deps Deps) *gin.Engine {
	if deps.Cfg.GoEnv != "development" {
		gin.SetMode(gin.ReleaseMode)
	}
	r := gin.New()
	r.Use(gin.Recovery())
	r.Use(requestid.New())
	r.Use(middleware.AccessLog(deps.Log))
	r.Use(middleware.SecurityHeaders())
	r.Use(middleware.MaxBodyBytes())
	r.Use(cors.New(cors.Config{
		AllowOrigins:     deps.Cfg.AllowedOrigins,
		AllowMethods:     []string{"GET", "POST", "PATCH", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Authorization", "Content-Type", "X-Request-Id"},
		AllowCredentials: true,
		MaxAge:           24 * time.Hour,
	}))
	if deps.RateLimiter != nil {
		r.Use(deps.RateLimiter.LimitGlobal())
	}

	r.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true, "ts": time.Now().Unix()})
	})

	policyProvider := NewPolicyProvider(deps.Chain)

	v1 := r.Group("/api/v1")
	registerRPC(v1, deps)
	registerPublic(v1, deps)
	registerPortfolio(v1, deps, policyProvider)
	registerQuotes(v1, deps, policyProvider)
	registerLoans(v1, deps)
	registerPool(v1, deps)
	registerKalshi(v1, deps, policyProvider)
	registerAdmin(v1, deps, policyProvider)
	registerLiquidation(v1, deps)
	registerUserProfile(v1, deps)
	if deps.Invites != nil {
		adminGate := []gin.HandlerFunc{
			deps.PrivyAuth.Required(),
			middleware.AdminAllowlist(deps.Cfg.AdminWalletAddresses, deps.Log, deps.Cfg.GoEnv != "production", deps.PrivyDir),
		}
		(&invites.Handler{Svc: deps.Invites, Log: deps.Log, Auth: deps.PrivyAuth}).Register(v1, adminGate...)
	}

	// In-house testnet faucet — registers a friendly 404 if Deps.Faucet is nil
	// (e.g. on mainnet where faucet is intentionally disabled).
	faucet.NewHandler(deps.Faucet).Register(v1, deps.PrivyAuth.Required())
	// SSE realtime streams — pushes loan/pool events to the
	// RealtimeProvider on the frontend so the UI updates in <200ms
	// instead of waiting for a 30s poll cycle.
	if deps.Streams != nil {
		streamsHandler := &streams.Handler{
			Hub:            deps.Streams,
			Auth:           deps.PrivyAuth,
			Log:            deps.Log,
			AllowAnonymous: deps.Cfg.GoEnv == "development" && os.Getenv("STREAMS_ALLOW_ANON") == "1",
		}
		streamsHandler.Register(v1)
	}

	return r
}

// ─────────  same-origin JSON-RPC proxy  ─────────

// registerRPC mounts the server-side JSON-RPC passthrough so the browser never
// talks to a third-party node directly (the Alchemy key stays on the server).
// It is rate-limited per-IP via LimitRPC and exempted from the strict global
// IP limit (chain reads poll frequently during tx flows).
func registerRPC(g *gin.RouterGroup, d Deps) {
	var rl gin.HandlerFunc
	if d.RateLimiter != nil {
		rl = d.RateLimiter.LimitRPC()
	}
	rpcproxy.NewHandler(d.Log, d.Cfg.RPCPrimary, d.Cfg.RPCFallback).Register(g, rl)
}

// ─────────  public metrics  ─────────

func registerPublic(g *gin.RouterGroup, d Deps) {
	g.GET("/public/stats", func(c *gin.Context) {
		var totalLoans int64
		var activeLoans int64
		var closedRepaid int64
		var closedLiquidated int64
		var totalBorrowedAtomic string
		var betaUsers int64
		var waitlistSize int64

		if err := d.DB.QueryRow(c.Request.Context(), `
			SELECT
				COUNT(*)::bigint,
				COUNT(*) FILTER (WHERE state = 'active')::bigint,
				COUNT(*) FILTER (WHERE state = 'closed_repaid')::bigint,
				COUNT(*) FILTER (WHERE state IN ('closed_liquidated', 'closed_bad_debt'))::bigint,
				COALESCE(SUM(principal_atomic)::text, '0')
			FROM loans`).Scan(
			&totalLoans,
			&activeLoans,
			&closedRepaid,
			&closedLiquidated,
			&totalBorrowedAtomic,
		); err != nil {
			httpx.AbortFromError(c, err, "public loan stats failed")
			return
		}

		if err := d.DB.QueryRow(c.Request.Context(), `
			SELECT COUNT(DISTINCT borrower_address)::bigint FROM loans`).Scan(&betaUsers); err != nil {
			httpx.AbortFromError(c, err, "public beta user stats failed")
			return
		}

		if err := d.DB.QueryRow(c.Request.Context(), `
			SELECT COUNT(*)::bigint FROM invites WHERE used = FALSE`).Scan(&waitlistSize); err != nil {
			httpx.AbortFromError(c, err, "public waitlist stats failed")
			return
		}

		markets, err := d.Markets.ListActive(c.Request.Context(), "")
		if err != nil {
			httpx.AbortFromError(c, err, "public markets stats failed")
			return
		}

		poolStats, err := d.LendingPool.Stats(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "public pool stats failed")
			return
		}

		repaymentRateBps := int64(0)
		totalClosed := closedRepaid + closedLiquidated
		if totalClosed > 0 {
			repaymentRateBps = (closedRepaid * 10000) / totalClosed
		}

		if b := d.Cfg; b != nil {
			adjusted := applyAnalyticsBaseline(b, publicStatsSnapshot{
				TotalLoansOpened:   totalLoans,
				ActiveLoans:        activeLoans,
				TotalValueBorrowed: totalBorrowedAtomic,
				BetaUsers:          betaUsers,
				WaitlistSize:       waitlistSize,
				RepaymentRateBps:   repaymentRateBps,
			}, totalClosed)
			totalLoans = adjusted.TotalLoansOpened
			activeLoans = adjusted.ActiveLoans
			totalBorrowedAtomic = adjusted.TotalValueBorrowed
			betaUsers = adjusted.BetaUsers
			waitlistSize = adjusted.WaitlistSize
			repaymentRateBps = adjusted.RepaymentRateBps
		}

		c.Header("Cache-Control", "public, max-age=60, stale-while-revalidate=120")
		c.JSON(http.StatusOK, gin.H{
			"totalLoansOpened":   totalLoans,
			"totalValueBorrowed": totalBorrowedAtomic,
			"activeLoans":        activeLoans,
			"repaymentRateBps":   repaymentRateBps,
			"totalDeposits":      poolStats.TotalDepositsAtomic,
			"currentApyBps":      poolStats.ApyBps,
			"utilisationBps":     poolStats.UtilisationBps,
			"betaUsers":          betaUsers,
			"waitlistSize":       waitlistSize,
			"marketsSupported":   len(markets),
			"updatedAtUnix":      time.Now().Unix(),
			"polygonscanBaseUrl": "https://amoy.polygonscan.com",
			"loanManagerAddress": strings.ToLower(d.Chain.LoanManager.Hex()),
			"chain":              "polygon_amoy",
		})
	})
}

func registerUserProfile(g *gin.RouterGroup, d Deps) {
	if d.UserProfiles == nil {
		return
	}
	userprofile.Register(g, d.UserProfiles, d.PrivyAuth.Required())
}

// ─────────  portfolio  ─────────

func registerPortfolio(g *gin.RouterGroup, d Deps, pp PolicyProvider) {
	getOrRefresh := func(c *gin.Context) {
		addr := strings.ToLower(strings.TrimSpace(c.Param("address")))
		if addr == "" || !isHexAddress(addr) {
			httpx.AbortJSON(c, httpx.ErrBadRequest)
			return
		}
		pol, err := pp.GetPolicy(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "policy fetch failed")
			return
		}
		ltv := underwriting.LTVParams{
			FloorBps: int64(pol.LtvFloorBps),
			RiskBps:  int64(pol.LtvRiskBps),
		}
		snap, err := d.Portfolio.FetchPolymarket(c.Request.Context(), addr, ltv, pol.PolicyVersion)
		if err != nil {
			httpx.AbortFromError(c, err, "portfolio fetch failed")
			return
		}
		if _, err := d.Portfolio.PersistSnapshot(c.Request.Context(), snap); err != nil {
			d.Log.Warn("persist snapshot", zap.Error(err))
		}
		if c.Request.Method == http.MethodGet {
			c.Header("Cache-Control", "private, max-age=8, stale-while-revalidate=60")
		} else {
			c.Header("Cache-Control", "no-store")
		}
		c.JSON(http.StatusOK, snap)
	}
	g.GET("/portfolio/:address", getOrRefresh)
	g.POST("/portfolio/:address/refresh", getOrRefresh)
}

// ─────────  quotes  ─────────

func registerQuotes(g *gin.RouterGroup, d Deps, pp PolicyProvider) {
	auth := d.PrivyAuth.Required()
	rl := d.RateLimiter.LimitQuotes()
	grp := g.Group("/quotes")
	grp.POST("", auth, rl, func(c *gin.Context) {
		var req quotes.QuoteRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		if !common.IsHexAddress(req.BorrowerAddress) {
			httpx.AbortJSON(c, httpx.ErrBadRequest)
			return
		}
		if d.Invites != nil {
			if err := d.Invites.EnsureBorrowerAllowlisted(c.Request.Context(), req.BorrowerAddress); err != nil {
				d.Log.Warn("borrower allowlist blocked quote",
					zap.String("borrower", strings.ToLower(strings.TrimSpace(req.BorrowerAddress))),
					zap.Error(err),
				)
				httpx.AbortJSON(c, httpx.New(
					http.StatusForbidden,
					"borrower_not_allowlisted",
					err.Error(),
				))
				return
			}
		}
		// We deliberately don't gate this on AddressMatches: Privy's JWT for a
		// MetaMask-only sign-in often exposes only the auto-created embedded
		// wallet, not the connected MetaMask address. The on-chain enforcement
		// is the real boundary — RelayLoanManager.openLoan rejects any signed
		// quote whose borrower != msg.sender, so a quote signed for the wrong
		// wallet is unusable. The /quotes rate limiter still applies.
		pol, err := pp.GetPolicy(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "policy fetch failed")
			return
		}
		out, err := d.Quotes.CreateQuote(c.Request.Context(), req, pol)
		if err != nil {
			d.Log.Warn("quote create failed",
				zap.String("borrower", strings.ToLower(strings.TrimSpace(req.BorrowerAddress))),
				zap.String("snapshotId", req.SnapshotID),
				zap.String("principalAtomic", req.PrincipalAtomic),
				zap.Int64("maturityTs", req.MaturityTs),
				zap.Error(err),
			)
			httpx.AbortJSON(c, quotes.MapCreateError(err))
			return
		}
		c.JSON(http.StatusOK, out)
	})

	grp.GET("/:quoteId", auth, func(c *gin.Context) {
		out, err := d.Quotes.Get(c.Request.Context(), c.Param("quoteId"))
		if err != nil {
			if db.IsNoRows(err) {
				httpx.AbortJSON(c, httpx.ErrNotFound)
				return
			}
			httpx.AbortFromError(c, err, "quote lookup failed")
			return
		}
		c.JSON(http.StatusOK, out)
	})
}

// ─────────  loans  ─────────

func registerLoans(g *gin.RouterGroup, d Deps) {
	auth := d.PrivyAuth.Required()
	gp := g.Group("/loans")
	gp.GET("", auth, func(c *gin.Context) {
		borrower := strings.ToLower(c.Query("borrower"))
		if borrower == "" {
			borrower = middleware.AddressFrom(c)
		}
		if !common.IsHexAddress(borrower) {
			httpx.AbortJSON(c, httpx.ErrBadRequest)
			return
		}
		// Loan history is on-chain data. Auth required, but we don't gate on
		// AddressMatches because Privy JWTs for MetaMask sign-in may not list
		// the connected wallet under linked_accounts.
		ll, err := d.Loans.ListByBorrower(c.Request.Context(), borrower)
		if err != nil {
			httpx.AbortFromError(c, err, "loans list failed")
			return
		}
		pending, err := d.Loans.ListPendingOpenSubmissions(c.Request.Context(), borrower)
		if err != nil {
			httpx.AbortFromError(c, err, "loans pending list failed")
			return
		}
		if ll == nil {
			ll = []*loans.LoanRecord{}
		}
		if pending == nil {
			pending = []loans.PendingLoanOpen{}
		}
		c.JSON(http.StatusOK, gin.H{"loans": ll, "pendingOpens": pending})
	})
	gp.GET("/:loanId", auth, func(c *gin.Context) {
		l, err := d.Loans.Get(c.Request.Context(), c.Param("loanId"))
		if err != nil {
			if db.IsNoRows(err) {
				httpx.AbortJSON(c, httpx.ErrNotFound)
				return
			}
			httpx.AbortFromError(c, err, "loan lookup failed")
			return
		}
		c.JSON(http.StatusOK, l)
	})
	gp.GET("/:loanId/drift", auth, func(c *gin.Context) {
		if d.Drift == nil {
			c.JSON(http.StatusOK, gin.H{"states": []any{}})
			return
		}
		st, err := d.Drift.GetByLoan(c.Request.Context(), c.Param("loanId"))
		if err != nil {
			httpx.AbortFromError(c, err, "drift lookup failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"states": st})
	})
	gp.POST("/open-submissions", auth, func(c *gin.Context) {
		var body struct {
			QuoteID string `json:"quoteId"`
			TxHash  string `json:"txHash"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		if err := d.Loans.RecordOpenSubmission(c.Request.Context(), body.QuoteID, body.TxHash); err != nil {
			httpx.AbortFromError(c, err, "record open failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"accepted": true})
	})
	gp.GET("/:loanId/repay-preview", auth, func(c *gin.Context) {
		ctx := c.Request.Context()
		l, err := d.Loans.Get(ctx, c.Param("loanId"))
		if err != nil {
			httpx.AbortJSON(c, httpx.ErrNotFound)
			return
		}

		// Borrower's settlement-asset balance + Vault allowance — best effort.
		// We surface zeros on RPC failure so the UI still renders sensibly,
		// but log the error so reconciler/observability picks it up.
		var balance, allowance string
		if d.Chain != nil && l.SettlementAsset != "" {
			owner := common.HexToAddress(l.BorrowerAddress)
			token := common.HexToAddress(l.SettlementAsset)
			if bal, err := d.Chain.ERC20BalanceOf(ctx, token, owner); err == nil {
				balance = bal.String()
			} else {
				d.Log.Warn("repay-preview balance", zap.Error(err))
			}
			if al, err := d.Chain.ERC20Allowance(ctx, token, owner, d.Chain.LoanManager); err == nil {
				allowance = al.String()
			} else {
				d.Log.Warn("repay-preview allowance", zap.Error(err))
			}
		}

		rc := loans.RepayContext{
			BalanceAtomic:      balance,
			AllowanceAtomic:    allowance,
			VaultAddress:       strings.ToLower(d.Chain.Vault.Hex()),
			LoanManagerAddress: strings.ToLower(d.Chain.LoanManager.Hex()),
		}
		out, err := d.Loans.BuildRepayPreview(ctx, l, rc)
		if err != nil {
			httpx.AbortFromError(c, err, "repay preview failed")
			return
		}
		c.JSON(http.StatusOK, out)
	})
	gp.POST("/:loanId/repay-submission", auth, func(c *gin.Context) {
		var body struct {
			TxHash string `json:"txHash"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		loanID := c.Param("loanId")
		if err := d.Loans.RecordRepaySubmission(c.Request.Context(), loanID, body.TxHash); err != nil {
			httpx.AbortFromError(c, err, "record repay failed")
			return
		}

		// Fast-path: if the user's wallet already produced a receipt (the
		// frontend awaits writeContractAsync before POSTing), we can decode
		// LoanRepaid and call MarkRepaid synchronously *right now* instead
		// of waiting ~8-20s for the next reconciler tick. This is what
		// makes the UI flip to "closed_repaid" within a single API
		// round-trip rather than after the next chain poll cycle.
		//
		// Fires in a goroutine because tx propagation across RPC providers
		// can have a few-second tail and we don't want to block the HTTP
		// response on it. The reconciler still owns canonical truth — this
		// is just a latency optimisation.
		if d.Chain != nil && body.TxHash != "" {
			go ingestRepayReceipt(d, loanID, body.TxHash)
		}

		c.JSON(http.StatusOK, gin.H{"accepted": true})
	})
}

// ingestRepayReceipt pulls the on-chain receipt for a repay tx and, if the
// LoanRepaid event is present, calls loans.MarkRepaid immediately so the
// next API read returns the closed state. Silent failure is fine — the
// reconciler will pick the event up on its next tick.
//
// Lives next to the handler (instead of in package reconciler) to keep the
// HTTP layer self-contained and avoid importing the reconciler package into
// httpapi; both modules are independent in the api binary's startup order.
func ingestRepayReceipt(d Deps, loanID, txHash string) {
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()

	hash := common.HexToHash(txHash)
	// Wait up to ~20s for the receipt to surface. The user's wallet
	// already saw confirmation, but the API's RPC endpoint may lag by a
	// block or two. Backoff cap at 8 attempts (~20s wall clock).
	var receipt *ethtypes.Receipt
	for attempt := 0; attempt < 8; attempt++ {
		r, err := d.Chain.TransactionReceipt(ctx, hash)
		if err == nil && r != nil {
			receipt = r
			break
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Duration(500+attempt*250) * time.Millisecond):
		}
	}
	if receipt == nil || receipt.Status != 1 {
		// Either timed out (reconciler will handle it) or the tx
		// reverted (no LoanRepaid event will ever exist for it).
		return
	}

	loanRepaidTopic := contracts.LoanManagerABI.Events["LoanRepaid"].ID
	wantLoanID := strings.ToLower(loanID)
	for _, lg := range receipt.Logs {
		if lg == nil || len(lg.Topics) == 0 || lg.Topics[0] != loanRepaidTopic {
			continue
		}
		// LoanRepaid(indexed bytes32 loanId, indexed address borrower, ...)
		// Topic[1] is the loan id; guard against decoding the wrong loan
		// in case the tx batched multiple LoanRepaid events.
		if len(lg.Topics) < 2 || strings.ToLower(lg.Topics[1].Hex()) != wantLoanID {
			continue
		}
		if err := d.Loans.MarkRepaid(ctx, loanID, txHash, lg.BlockNumber); err != nil {
			d.Log.Warn("fast-path MarkRepaid failed", zap.Error(err), zap.String("loanId", loanID))
			return
		}
		// Fast-path SSE: push the closed state to the RealtimeProvider so
		// the borrower's UI flips within the same HTTP round-trip rather
		// than waiting for the next reconciler tick (~8-20s).
		if d.Streams != nil {
			borrower := ""
			if l, err := d.Loans.Get(ctx, loanID); err == nil && l != nil {
				borrower = strings.ToLower(l.BorrowerAddress)
			}
			d.Streams.Publish(borrower, streams.Event{
				Type: "loan.repaid",
				Payload: map[string]any{
					"loanId":   strings.ToLower(loanID),
					"borrower": borrower,
					"txHash":   strings.ToLower(txHash),
					"source":   "fast_path",
				},
			})
		}
		_ = d.Loans.MarkOriginationFeeCollected(ctx, loanID, txHash)
		d.Log.Info("fast-path: repay confirmed",
			zap.String("loanId", loanID),
			zap.String("txHash", txHash),
			zap.Uint64("block", lg.BlockNumber),
		)
		return
	}
}

// ─────────  pool / earn  ─────────

func registerPool(g *gin.RouterGroup, d Deps) {
	auth := d.PrivyAuth.Required()
	g.GET("/pool/stats", func(c *gin.Context) {
		out, err := d.LendingPool.Stats(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "pool stats failed")
			return
		}
		c.Header("Cache-Control", "public, max-age=8, stale-while-revalidate=30")
		c.JSON(http.StatusOK, out)
	})
	g.GET("/pool/apy-history", func(c *gin.Context) {
		days := 30
		if v := c.Query("days"); v != "" {
			// permissive parse — invalid → default
			_, _ = parseIntInto(v, &days)
		}
		pts, err := d.LendingPool.ApyHistory(c.Request.Context(), days)
		if err != nil {
			httpx.AbortFromError(c, err, "apy history failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"points": pts})
	})
	g.GET("/pool/position/:address", auth, func(c *gin.Context) {
		addr := strings.ToLower(c.Param("address"))
		if !common.IsHexAddress(addr) {
			httpx.AbortJSON(c, httpx.ErrBadRequest)
			return
		}
		// Lender position is derived from on-chain rlUSDC balance — public
		// data. We don't gate on AddressMatches for the same Privy/MetaMask
		// reason as /quotes and /loans above.
		pos, err := d.LendingPool.Position(c.Request.Context(), addr)
		if err != nil {
			httpx.AbortFromError(c, err, "position failed")
			return
		}
		c.JSON(http.StatusOK, pos)
	})
	g.POST("/pool/deposit-submission", auth, func(c *gin.Context) {
		var body struct {
			TxHash     string `json:"txHash"`
			UsdcAtomic string `json:"usdcAtomic"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		// Persist the submission so the reconciler's pool-backfill loop can
		// fast-path the Deposited event from `eth_getTransactionReceipt`,
		// which (unlike eth_getLogs) is not subject to the 10-block window
		// limit on free-tier Alchemy. Without this, a fresh deposit can be
		// invisible in /portfolio for hours while the cursor walks forward.
		lender := middleware.AddressFrom(c)
		if err := d.LendingPool.RecordSubmission(
			c.Request.Context(), lender,
			lendingpool.SubmissionDeposit, body.TxHash, body.UsdcAtomic,
		); err != nil {
			// Don't fail the whole submission — the slow log-scan will still
			// catch this eventually. Log loudly so we notice the regression.
			d.Log.Warn("pool deposit submission: record failed",
				zap.String("txHash", body.TxHash),
				zap.String("lender", lender),
				zap.Error(err),
			)
		}
		d.Log.Info("pool deposit submitted",
			zap.String("txHash", body.TxHash),
			zap.String("usdcAtomic", body.UsdcAtomic),
			zap.String("lender", lender),
		)
		c.JSON(http.StatusOK, gin.H{"accepted": true})
	})
	g.POST("/pool/withdraw-submission", auth, func(c *gin.Context) {
		var body struct {
			TxHash       string `json:"txHash"`
			RlUsdcAtomic string `json:"rlUsdcAtomic"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		lender := middleware.AddressFrom(c)
		if err := d.LendingPool.RecordSubmission(
			c.Request.Context(), lender,
			lendingpool.SubmissionWithdraw, body.TxHash, body.RlUsdcAtomic,
		); err != nil {
			d.Log.Warn("pool withdraw submission: record failed",
				zap.String("txHash", body.TxHash),
				zap.String("lender", lender),
				zap.Error(err),
			)
		}
		d.Log.Info("pool withdraw submitted",
			zap.String("txHash", body.TxHash),
			zap.String("rlUsdcAtomic", body.RlUsdcAtomic),
			zap.String("lender", lender),
		)
		c.JSON(http.StatusOK, gin.H{"accepted": true})
	})
}

// ─────────  kalshi  ─────────

func registerKalshi(g *gin.RouterGroup, d Deps, pp PolicyProvider) {
	auth := d.PrivyAuth.Required()
	g.POST("/kalshi/api-key", auth, func(c *gin.Context) {
		var body struct {
			Address      string `json:"address"`
			ApiKey       string `json:"apiKey"`
			SubAccountID string `json:"subAccountId"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		if !middleware.AddressMatches(c, body.Address) {
			httpx.AbortJSON(c, httpx.ErrForbidden)
			return
		}
		id, err := d.Kalshi.StoreAPIKey(c.Request.Context(), body.Address, body.SubAccountID, body.ApiKey)
		if err != nil {
			httpx.AbortFromError(c, err, "api key store failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"apiKeyId": id})
	})
	g.GET("/kalshi/positions/:address", auth, func(c *gin.Context) {
		addr := strings.ToLower(c.Param("address"))
		if !middleware.AddressMatches(c, addr) {
			httpx.AbortJSON(c, httpx.ErrForbidden)
			return
		}
		out, err := d.Kalshi.CheckHealth(c.Request.Context(), addr)
		if err != nil {
			d.Log.Warn("kalshi check", zap.Error(err))
		}
		c.JSON(http.StatusOK, out)
	})
	g.POST("/kalshi/portfolio-snapshot", auth, func(c *gin.Context) {
		var body struct {
			Address string `json:"address"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		if !middleware.AddressMatches(c, body.Address) {
			httpx.AbortJSON(c, httpx.ErrForbidden)
			return
		}
		pol, err := pp.GetPolicy(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "policy fetch failed")
			return
		}
		ltv := underwriting.LTVParams{
			FloorBps: int64(pol.LtvKalshiFloorBps),
			RiskBps:  int64(pol.LtvKalshiRiskBps),
		}
		snap, err := d.Kalshi.BuildSnapshot(c.Request.Context(), body.Address, pol.PolicyVersion, ltv)
		if err != nil {
			httpx.AbortFromError(c, err, "kalshi snapshot failed")
			return
		}
		if _, err := d.Portfolio.PersistSnapshot(c.Request.Context(), snap); err != nil {
			d.Log.Warn("kalshi persist snapshot", zap.Error(err))
		}
		c.JSON(http.StatusOK, snap)
	})
}

// ─────────  admin  ─────────

func registerAdmin(g *gin.RouterGroup, d Deps, pp PolicyProvider) {
	auth := d.PrivyAuth.Required()
	chain := []gin.HandlerFunc{
		auth,
		middleware.AdminAllowlist(d.Cfg.AdminWalletAddresses, d.Log, d.Cfg.GoEnv != "production", d.PrivyDir),
	}
	gp := g.Group("/admin", chain...)

	// Testnet-only liquidation harness — set-grace-period / force-overdue /
	// execute-plan. Refuses to run on mainnet (chain id 137) and when the
	// keeper wallet was not loaded. Implementation in admin_testnet.go.
	registerAdminTestnet(gp, d)

	// POST /admin/loans/:loanId/resync — emergency unstick for a single
	// loan when the reconciler cursor is many blocks behind head. Pulls the
	// most recent repay_submission audit row for the loan, fetches its
	// receipt, decodes any LoanRepaid event and writes the closed state
	// synchronously. Idempotent (MarkRepaid uses UPDATE … WHERE state…),
	// safe to retry. Use case: user repaid 6 hours ago, RPC tier can't keep
	// up, support hits this endpoint to flip UI state immediately.
	gp.POST("/loans/:loanId/resync", func(c *gin.Context) {
		loanID := strings.ToLower(strings.TrimSpace(c.Param("loanId")))
		if loanID == "" {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_request", "missing loanId"))
			return
		}
		pending, err := d.Loans.ListUnindexedRepaySubmissions(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "list pending repays failed")
			return
		}
		var txHash string
		for _, p := range pending {
			if p.LoanID == loanID {
				txHash = p.TxHash
				break
			}
		}
		if txHash == "" {
			c.JSON(http.StatusOK, gin.H{
				"resynced": false,
				"reason":   "no pending repay_submission for this loan (already closed, or no repay tx recorded)",
			})
			return
		}
		ingestRepayReceipt(d, loanID, txHash)
		c.JSON(http.StatusOK, gin.H{
			"resynced": true,
			"txHash":   txHash,
			"loanId":   loanID,
		})
	})

	gp.GET("/system-status", func(c *gin.Context) {
		pol, err := pp.GetPolicy(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "policy fetch failed")
			return
		}
		modes := []string{"NORMAL", "QUOTE_PAUSE", "BORROW_PAUSE", "REPAY_ONLY"}
		mode := "NORMAL"
		if int(pol.Mode) < len(modes) {
			mode = modes[pol.Mode]
		}
		c.JSON(http.StatusOK, gin.H{
			"mode":                 mode,
			"policyVersion":        pol.PolicyVersion,
			"ltvFloorBps":          pol.LtvFloorBps,
			"ltvRiskBps":           pol.LtvRiskBps,
			"ltvKalshiFloorBps":    pol.LtvKalshiFloorBps,
			"ltvKalshiRiskBps":     pol.LtvKalshiRiskBps,
			"perBorrowerCapAtomic": pol.PerBorrowerCap.String(),
			"globalCapAtomic":      pol.GlobalCap.String(),
			"settlementAsset":      strings.ToLower(d.Chain.SettlementAsset.Hex()),
			"policySigner":         strings.ToLower(pol.PolicySigner.Hex()),
		})
	})
	gp.GET("/markets", func(c *gin.Context) {
		mm, err := d.Markets.ListActive(c.Request.Context(), "")
		if err != nil {
			httpx.AbortFromError(c, err, "markets list failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"markets": mm})
	})
	gp.POST("/markets", func(c *gin.Context) {
		var body markets.Market
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		if err := d.Markets.Upsert(c.Request.Context(), &body); err != nil {
			httpx.AbortFromError(c, err, "markets upsert failed")
			return
		}
		c.JSON(http.StatusOK, body)
	})
	gp.GET("/audit-events", func(c *gin.Context) {
		rows, err := d.DB.Query(c.Request.Context(), `
            SELECT id, type, actor, payload_json, COALESCE(request_id,''), EXTRACT(EPOCH FROM created_at)::bigint
              FROM audit_events ORDER BY id DESC LIMIT 200`)
		if err != nil {
			httpx.AbortFromError(c, err, "audit list failed")
			return
		}
		defer rows.Close()
		type ev struct {
			ID        int64  `json:"id"`
			Type      string `json:"type"`
			Actor     string `json:"actor"`
			Payload   any    `json:"payload"`
			RequestID string `json:"requestId,omitempty"`
			CreatedAt int64  `json:"createdAt"`
		}
		var out []ev
		for rows.Next() {
			var e ev
			var raw []byte
			if err := rows.Scan(&e.ID, &e.Type, &e.Actor, &raw, &e.RequestID, &e.CreatedAt); err == nil {
				e.Payload = string(raw)
				out = append(out, e)
			}
		}
		c.JSON(http.StatusOK, gin.H{"events": out})
	})
	gp.GET("/drift/active", func(c *gin.Context) {
		if d.Drift == nil {
			c.JSON(http.StatusOK, gin.H{"alerts": []any{}})
			return
		}
		alerts, err := d.Drift.ListActiveAlerts(c.Request.Context(), 100)
		if err != nil {
			httpx.AbortFromError(c, err, "drift alerts failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"alerts": alerts})
	})
	gp.GET("/categories", func(c *gin.Context) {
		if d.FeatureStore == nil {
			c.JSON(http.StatusOK, gin.H{"categories": map[string]any{}})
			return
		}
		usage, err := d.FeatureStore.CategoryUtilisation(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "category utilisation failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"categories": usage})
	})
	gp.POST("/shadow-analyse", func(c *gin.Context) {
		var body struct {
			Address string `json:"address"`
			Source  string `json:"source"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		pol, err := pp.GetPolicy(c.Request.Context())
		if err != nil {
			httpx.AbortFromError(c, err, "policy fetch failed")
			return
		}
		ltv := underwriting.LTVParams{
			FloorBps: int64(pol.LtvFloorBps),
			RiskBps:  int64(pol.LtvRiskBps),
		}
		snap, err := d.Portfolio.FetchPolymarket(c.Request.Context(), body.Address, ltv, pol.PolicyVersion)
		if err != nil {
			httpx.AbortFromError(c, err, "shadow failed")
			return
		}
		c.JSON(http.StatusOK, snap)
	})
}

// ─────────  liquidation  ─────────

func registerLiquidation(g *gin.RouterGroup, d Deps) {
	auth := d.PrivyAuth.Required()

	g.POST("/loans/:loanId/liquidation-plan", auth, func(c *gin.Context) {
		plan, err := d.Liquidation.GeneratePlan(c.Request.Context(), c.Param("loanId"))
		if err != nil {
			httpx.AbortFromError(c, err, "plan generation failed")
			return
		}
		c.JSON(http.StatusOK, plan)
	})
	g.POST("/liquidations/:planId/approve", auth, func(c *gin.Context) {
		out, err := d.Liquidation.Approve(c.Request.Context(), c.Param("planId"), middleware.AddressFrom(c))
		if err != nil {
			httpx.AbortFromError(c, err, "approve failed")
			return
		}
		c.JSON(http.StatusOK, out)
	})
	g.GET("/liquidations/:planId", auth, func(c *gin.Context) {
		plan, err := d.Liquidation.Get(c.Request.Context(), c.Param("planId"))
		if err != nil {
			httpx.AbortJSON(c, httpx.ErrNotFound)
			return
		}
		c.JSON(http.StatusOK, plan)
	})
}

// ─────────  helpers  ─────────

func parseIntInto(s string, dst *int) (int, error) {
	v := 0
	for _, ch := range s {
		if ch < '0' || ch > '9' {
			return 0, nil
		}
		v = v*10 + int(ch-'0')
	}
	if v > 0 {
		*dst = v
	}
	return v, nil
}

func isHexAddress(s string) bool { return common.IsHexAddress(s) }
