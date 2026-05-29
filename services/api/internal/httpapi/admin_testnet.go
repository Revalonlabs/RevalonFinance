// Testnet-only admin endpoints used to drive the bad-debt liquidation
// lifecycle from the UI without dropping to `cast`.
//
// Surface area (all under /api/v1/admin/testnet/, all POST):
//  1. set-grace-period   { seconds }            → RelayLoanManager.setGracePeriod(uint48)
//  2. force-overdue      { loanId }             → RelayLoanManager.markOverdue(bytes32)
//  3. execute-plan       { loanId, opsFlatFeeAtomic?, opsResidualPctBps? }
//     → RelayLiquidationExecutor.openPlan(...)
//     then .finalize(loanId) in the same request.
//     (executeMerge/executeRedeem are intentionally skipped — this endpoint
//     is purpose-built for the YES-only "100% bad debt" path.)
//
// Two gates apply to every endpoint here:
//   - d.Cfg.ChainID != 137    — never callable against Polygon mainnet
//   - d.KeeperWallet != nil   — server must have the keeper hot wallet loaded
//
// The wallet is shared with the existing keeper goroutine (same env var:
// KEEPER_PRIVATE_KEY) so the same address holds KEEPER_ROLE on the executor
// and ADMIN_ROLE on the LoanManager (deployer address grants both per
// `apps/contracts/scripts/deploy.ts`).
//
// Authentication is the same Privy JWT middleware that protects the rest of
// /admin/*, plus middleware.AdminAllowlist — so only a wallet listed in
// ADMIN_WALLET_ADDRESSES (matched against the wallets inside the caller's Privy
// JWT) can reach these routes. The testnet chain/keeper gates below are an
// additional, independent layer on top of that allowlist.
package httpapi

import (
	"errors"
	"math/big"
	"net/http"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/pkg/httpx"
)

// mainnetChainID is the Polygon mainnet chain id. Testnet endpoints refuse to
// run when Cfg.ChainID equals this value.
const mainnetChainID int64 = 137

// registerAdminTestnet mounts the testnet-only admin routes under the
// already-authenticated /admin group. It is called from registerAdmin.
//
// Routes registered:
//
//	POST /admin/testnet/set-grace-period
//	POST /admin/testnet/force-overdue
//	POST /admin/testnet/execute-plan
func registerAdminTestnet(gp *gin.RouterGroup, d Deps) {
	tn := gp.Group("/testnet", testnetGuard(d))

	tn.POST("/set-grace-period", handleSetGracePeriod(d))
	tn.POST("/force-overdue", handleForceOverdue(d))
	tn.POST("/execute-plan", handleExecutePlan(d))
}

// testnetGuard refuses requests when the server is configured for mainnet OR
// when the keeper wallet was not loaded (KEEPER_PRIVATE_KEY missing). Returns
// 403 / 503 respectively with structured error bodies the SDK can introspect.
func testnetGuard(d Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		if d.Cfg.ChainID == mainnetChainID {
			httpx.AbortJSON(c, httpx.New(
				http.StatusForbidden,
				"testnet_only",
				"testnet admin endpoints are disabled on Polygon mainnet",
			))
			return
		}
		if d.KeeperWallet == nil {
			httpx.AbortJSON(c, httpx.New(
				http.StatusServiceUnavailable,
				"keeper_wallet_unset",
				"server has no keeper wallet loaded — set KEEPER_PRIVATE_KEY in the API env",
			))
			return
		}
		c.Next()
	}
}

// ─────────  set-grace-period  ─────────

type setGracePeriodRequest struct {
	// Seconds is the new gracePeriod value. RelayLoanManager.setGracePeriod
	// requires 0 < seconds <= 30 days. The contract field is uint48 so the
	// max representable value is ~8.9 million years — the on-chain require()
	// is the binding limit here.
	Seconds uint64 `json:"seconds"`
}

func handleSetGracePeriod(d Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var body setGracePeriodRequest
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_request", err.Error()))
			return
		}
		if body.Seconds == 0 || body.Seconds > uint64(30*24*60*60) {
			httpx.AbortJSON(c, httpx.New(
				http.StatusBadRequest,
				"bad_request",
				"seconds must be in (0, 30 days]; RelayLoanManager.setGracePeriod will revert otherwise",
			))
			return
		}

		// uint48 on-chain; bounded above by the 30-day check so the conversion
		// is safe.
		hash, err := d.KeeperWallet.SendCall(
			c.Request.Context(),
			d.Chain.LoanManager,
			contracts.LoanManagerABI,
			"setGracePeriod",
			new(big.Int).SetUint64(body.Seconds),
		)
		if err != nil {
			d.Log.Warn("testnet set-grace-period",
				zap.Uint64("seconds", body.Seconds),
				zap.Error(err),
			)
			httpx.AbortFromError(c, err, "setGracePeriod tx failed")
			return
		}

		d.Log.Info("testnet set-grace-period",
			zap.String("txHash", hash.Hex()),
			zap.Uint64("seconds", body.Seconds),
		)
		c.JSON(http.StatusOK, gin.H{
			"txHash":  hash.Hex(),
			"seconds": body.Seconds,
		})
	}
}

// ─────────  force-overdue  ─────────

type forceOverdueRequest struct {
	// LoanID is the 0x-prefixed loan id (bytes32 hex). Must reference an
	// Active loan whose maturityTs has already passed; the contract enforces
	// that.
	LoanID string `json:"loanId"`
}

func handleForceOverdue(d Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var body forceOverdueRequest
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_request", err.Error()))
			return
		}
		loanID32, err := decodeLoanID(body.LoanID)
		if err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_request", err.Error()))
			return
		}

		hash, err := d.KeeperWallet.SendCall(
			c.Request.Context(),
			d.Chain.LoanManager,
			contracts.LoanManagerABI,
			"markOverdue",
			loanID32,
		)
		if err != nil {
			d.Log.Warn("testnet force-overdue",
				zap.String("loanId", body.LoanID),
				zap.Error(err),
			)
			httpx.AbortFromError(c, err, "markOverdue tx failed")
			return
		}

		d.Log.Info("testnet force-overdue",
			zap.String("txHash", hash.Hex()),
			zap.String("loanId", body.LoanID),
		)
		c.JSON(http.StatusOK, gin.H{
			"txHash": hash.Hex(),
			"loanId": strings.ToLower(body.LoanID),
		})
	}
}

// ─────────  execute-plan  ─────────

type executePlanRequest struct {
	// LoanID must be in state liquidation_pending (the chain refuses earlier
	// states inside RelayLiquidationExecutor.openPlan/finalize).
	LoanID string `json:"loanId"`
	// OpsFlatFeeAtomic is the flat liquidation fee in atomic USDC. Optional —
	// when zero, the executor falls back to DEFAULT_OPS_FLAT_FEE = 500000
	// (= 0.50 USDC).
	OpsFlatFeeAtomic string `json:"opsFlatFeeAtomic,omitempty"`
	// OpsResidualPctBps is the residual-sale fee in basis points. Optional —
	// when zero, the executor falls back to DEFAULT_OPS_RESIDUAL_BPS = 500
	// (= 5%).
	OpsResidualPctBps uint16 `json:"opsResidualPctBps,omitempty"`
}

// executePlanResponse surfaces both tx hashes so the UI can link to a block
// explorer for each step independently.
type executePlanResponse struct {
	LoanID         string `json:"loanId"`
	OpenPlanTxHash string `json:"openPlanTxHash"`
	FinalizeTxHash string `json:"finalizeTxHash"`
}

func handleExecutePlan(d Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var body executePlanRequest
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_request", err.Error()))
			return
		}
		loanID32, err := decodeLoanID(body.LoanID)
		if err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_request", err.Error()))
			return
		}

		// Look up the loan so we can supply (borrower, outstandingDebt) to
		// openPlan. Mirrors the Hardhat task's flow.
		loan, err := d.Loans.Get(c.Request.Context(), strings.ToLower(body.LoanID))
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				httpx.AbortJSON(c, httpx.ErrNotFound)
				return
			}
			httpx.AbortFromError(c, err, "loan lookup failed")
			return
		}
		if loan.State != "liquidation_pending" {
			httpx.AbortJSON(c, httpx.New(
				http.StatusConflict,
				"bad_state",
				"loan must be in state liquidation_pending; current state is "+loan.State,
			))
			return
		}

		opsFlatFee, err := parseAtomicBigInt(body.OpsFlatFeeAtomic, big.NewInt(0))
		if err != nil {
			httpx.AbortJSON(c, httpx.New(
				http.StatusBadRequest,
				"bad_request",
				"opsFlatFeeAtomic: "+err.Error(),
			))
			return
		}
		opsResidualBps := new(big.Int).SetUint64(uint64(body.OpsResidualPctBps))
		if opsResidualBps.Cmp(big.NewInt(10_000)) > 0 {
			httpx.AbortJSON(c, httpx.New(
				http.StatusBadRequest,
				"bad_request",
				"opsResidualPctBps must be <= 10000 (100%)",
			))
			return
		}

		outstandingDebt, ok := new(big.Int).SetString(loan.OutstandingDebtAtomic, 10)
		if !ok {
			httpx.AbortJSON(c, httpx.New(
				http.StatusInternalServerError,
				"server_error",
				"loan.outstandingDebtAtomic not a valid integer",
			))
			return
		}

		// openPlan ───────────────────────────────────────────────────────
		openHash, err := d.KeeperWallet.SendCall(
			c.Request.Context(),
			d.Chain.LiquidationExecutor,
			contracts.LiquidationExecutorABI,
			"openPlan",
			loanID32,
			common.HexToAddress(loan.BorrowerAddress),
			outstandingDebt,
			opsFlatFee,
			opsResidualBps,
		)
		if err != nil {
			d.Log.Warn("testnet execute-plan openPlan",
				zap.String("loanId", body.LoanID),
				zap.Error(err),
			)
			httpx.AbortFromError(c, err, "openPlan tx failed")
			return
		}
		d.Log.Info("testnet execute-plan openPlan",
			zap.String("txHash", openHash.Hex()),
			zap.String("loanId", body.LoanID),
		)

		// Small delay so the openPlan tx lands in a block before we finalize.
		// The executor's finalize() requires plan.opened==true, which is only
		// true once openPlan's storage write is mined. 4s is enough for Amoy's
		// ~2s block time. Without this pause finalize() reverts with
		// PlanNotOpen() on the same-second submission.
		time.Sleep(4 * time.Second)

		// finalize ──────────────────────────────────────────────────────
		finHash, err := d.KeeperWallet.SendCall(
			c.Request.Context(),
			d.Chain.LiquidationExecutor,
			contracts.LiquidationExecutorABI,
			"finalize",
			loanID32,
		)
		if err != nil {
			d.Log.Warn("testnet execute-plan finalize",
				zap.String("loanId", body.LoanID),
				zap.String("openPlanTxHash", openHash.Hex()),
				zap.Error(err),
			)
			httpx.AbortFromError(c, err, "finalize tx failed")
			return
		}
		d.Log.Info("testnet execute-plan finalize",
			zap.String("txHash", finHash.Hex()),
			zap.String("loanId", body.LoanID),
		)

		c.JSON(http.StatusOK, executePlanResponse{
			LoanID:         strings.ToLower(body.LoanID),
			OpenPlanTxHash: openHash.Hex(),
			FinalizeTxHash: finHash.Hex(),
		})
	}
}

// ─────────  helpers  ─────────

// decodeLoanID accepts a 0x-prefixed 32-byte hex string and returns the
// fixed-size byte array the ABI packer needs.
func decodeLoanID(s string) ([32]byte, error) {
	var out [32]byte
	trimmed := strings.TrimSpace(s)
	if !strings.HasPrefix(trimmed, "0x") {
		return out, errors.New("loanId must be 0x-prefixed hex")
	}
	hex := trimmed[2:]
	if len(hex) != 64 {
		return out, errors.New("loanId must be 32 bytes (64 hex chars after 0x)")
	}
	for i := 0; i < 32; i++ {
		var b byte
		for j := 0; j < 2; j++ {
			c := hex[i*2+j]
			var nibble byte
			switch {
			case c >= '0' && c <= '9':
				nibble = c - '0'
			case c >= 'a' && c <= 'f':
				nibble = c - 'a' + 10
			case c >= 'A' && c <= 'F':
				nibble = c - 'A' + 10
			default:
				return out, errors.New("loanId contains non-hex characters")
			}
			b = b<<4 | nibble
		}
		out[i] = b
	}
	return out, nil
}

// parseAtomicBigInt parses a decimal string into a big.Int. Empty input
// returns `defaultVal` (the contract supplies its own default when value is
// zero). Returns an error on negative or malformed inputs.
func parseAtomicBigInt(s string, defaultVal *big.Int) (*big.Int, error) {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return new(big.Int).Set(defaultVal), nil
	}
	v, ok := new(big.Int).SetString(trimmed, 10)
	if !ok {
		return nil, errors.New("not a decimal integer")
	}
	if v.Sign() < 0 {
		return nil, errors.New("must be non-negative")
	}
	return v, nil
}
