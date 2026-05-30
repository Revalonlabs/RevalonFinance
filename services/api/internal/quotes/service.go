// Package quotes is the off-chain credit decision engine.
//
// Flow:
//  1. Borrower has a fresh snapshot (observed in `portfolio_snapshots`).
//  2. POST /api/v1/quotes runs underwriting (Compute Borrow Base + Fee).
//  3. We build a Quote struct, EIP-712 sign it, persist it (state=pending).
//  4. Borrower submits to LoanManager.openLoan(quote, sig, bundle) on-chain.
//  5. Reconciler observes LoanOpened and marks the quote consumed.
package quotes

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/google/uuid"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/loans"
	"github.com/revalon/api/internal/portfolio"
	"github.com/revalon/api/internal/signer"
	"github.com/revalon/api/internal/underwriting"
	"github.com/revalon/api/pkg/ethutil"
	"github.com/revalon/api/pkg/money"
)

// Service exposes CreateQuote and supporting helpers.
type Service struct {
	db           *db.Pool
	chain        *contracts.Client
	signer       signer.SignerKey
	portfolio    *portfolio.Service
	feeCfg       underwriting.FeeTierConfig
	ltvEngine    *underwriting.LTVEngine    // dynamic LTV — nil-safe, falls through to base
	featureStore *underwriting.FeatureStore // market_features_cache + ltv_decisions
	log          *zap.Logger
	domain       [32]byte
}

func NewService(
	db *db.Pool,
	chain *contracts.Client,
	signerKey signer.SignerKey,
	portfolioSvc *portfolio.Service,
	feeCfg underwriting.FeeTierConfig,
	ltvEngine *underwriting.LTVEngine,
	featureStore *underwriting.FeatureStore,
	log *zap.Logger,
) *Service {
	return &Service{
		db:           db,
		chain:        chain,
		signer:       signerKey,
		portfolio:    portfolioSvc,
		feeCfg:       feeCfg,
		ltvEngine:    ltvEngine,
		featureStore: featureStore,
		log:          log,
		domain:       signer.DomainSeparator(chain.ChainID, chain.LoanManager),
	}
}

// QuoteRequest mirrors @revalon/types.QuoteRequest.
type QuoteRequest struct {
	BorrowerAddress string `json:"borrowerAddress"`
	SnapshotID      string `json:"snapshotId"`
	PrincipalAtomic string `json:"principalAtomic"`
	MaturityTs      int64  `json:"maturityTs"`
	SettlementAsset string `json:"settlementAsset,omitempty"`
}

// QuoteResponse mirrors @revalon/types.QuoteResponse.
type QuoteResponse struct {
	QuoteID         string             `json:"quoteId"`
	Borrower        string             `json:"borrower"`
	PrincipalAtomic string             `json:"principalAtomic"`
	FeeAtomic       string             `json:"feeAtomic"`
	DebtAtMaturity  string             `json:"debtAtMaturityAtomic"`
	CollateralHash  string             `json:"collateralHash"`
	PolicyVersion   uint64             `json:"policyVersion"`
	Nonce           string             `json:"nonce"`
	MaturityTs      int64              `json:"maturityTs"`
	ExpiresAt       int64              `json:"expiresAt"`
	SettlementAsset string             `json:"settlementAsset"`
	DigestHex       string             `json:"digestHex"`
	SignatureHex    string             `json:"signatureHex"`
	Bundle          []QuoteBundleEntry `json:"bundle"`
	State           string             `json:"state"`

	// Dynamic LTV — exposed for the borrow-page tooltip and audit dashboards.
	BorrowBaseAtomic string          `json:"borrowBaseAtomic"`
	EffectiveLTVBPS  int             `json:"effectiveLtvBps"`
	LTVPerCondition  []LTVPerCondCtx `json:"ltvPerCondition"`
	LTVExplanation   string          `json:"ltvExplanation,omitempty"`
}

// LTVPerCondCtx is the per-leg dynamic LTV that contributed to borrowBase.
type LTVPerCondCtx struct {
	ConditionID    string `json:"conditionId"`
	FloorLTVBPS    int    `json:"floorLtvBps"`
	RiskLTVBPS     int    `json:"riskLtvBps"`
	BaseFloorBPS   int    `json:"baseFloorBps"`
	BaseRiskBPS    int    `json:"baseRiskBps"`
	HardCapApplied bool   `json:"hardCapApplied"`
	FallbackUsed   bool   `json:"fallbackUsed"`
	Explanation    string `json:"explanation,omitempty"`
}

type QuoteBundleEntry struct {
	TokenID string `json:"tokenId"`
	Amount  string `json:"amount"`
}

// CreateQuote validates the request, runs underwriting, signs the quote, persists it.
func (s *Service) CreateQuote(ctx context.Context, req QuoteRequest, policy *contracts.PolicyConfig) (*QuoteResponse, error) {
	borrower, err := normaliseAddr(req.BorrowerAddress)
	if err != nil {
		return nil, err
	}
	if req.SnapshotID == "" {
		return nil, errors.New("quotes: snapshotId required")
	}

	principal, err := money.FromAtomicString(req.PrincipalAtomic)
	if err != nil || principal.IsZero() || principal.IsNegative() {
		return nil, errors.New("quotes: principal must be positive atomic")
	}
	if principal.BigInt().Cmp(policy.MinLoanPrincipal) < 0 {
		return nil, fmt.Errorf("quotes: principal below minLoanPrincipal=%s", policy.MinLoanPrincipal.String())
	}

	now := time.Now().Unix()
	if req.MaturityTs <= now {
		return nil, errors.New("quotes: maturityTs must be in the future")
	}
	term := req.MaturityTs - now
	if uint64(term) < policy.MinLoanTermSeconds || uint64(term) > policy.MaxLoanTermSeconds {
		return nil, fmt.Errorf("quotes: term %ds outside [%d..%d]", term, policy.MinLoanTermSeconds, policy.MaxLoanTermSeconds)
	}

	// Load the snapshot — caller must have just created one.
	snap, err := s.portfolio.LoadSnapshot(ctx, req.SnapshotID)
	if err != nil {
		return nil, fmt.Errorf("quotes: load snapshot: %w", err)
	}
	if !strings.EqualFold(snap.Address, borrower) {
		return nil, errors.New("quotes: snapshot belongs to different address")
	}
	if snap.PolicyVersion != policy.PolicyVersion {
		return nil, fmt.Errorf("quotes: snapshot policy_version=%d != active=%d (refresh portfolio)",
			snap.PolicyVersion, policy.PolicyVersion)
	}

	// Run underwriting.
	defaultLTV := underwriting.LTVParams{
		FloorBps: int64(policy.LtvFloorBps),
		RiskBps:  int64(policy.LtvRiskBps),
	}
	if snap.Source == "kalshi" {
		defaultLTV = underwriting.LTVParams{
			FloorBps: int64(policy.LtvKalshiFloorBps),
			RiskBps:  int64(policy.LtvKalshiRiskBps),
		}
	}

	// Per-leg dynamic LTV. Reconstitutes the underwriting.PositionLeg slice
	// from the snapshot rows so we can call ComputeBorrowBaseDynamic.
	legs, conditionIDs := snapshotToLegs(snap)
	byCondition := make(map[string]underwriting.LegLTV, len(conditionIDs))
	perConditionCtx := make([]LTVPerCondCtx, 0, len(conditionIDs))
	decisionRows := make([]underwriting.LTVDecisionRow, 0, len(conditionIDs))
	explanationLines := make([]string, 0, len(conditionIDs))

	if s.ltvEngine != nil && s.featureStore != nil && len(conditionIDs) > 0 {
		features, ferr := s.featureStore.GetLatestFeatures(ctx, conditionIDs)
		if ferr != nil {
			s.log.Warn("quotes: feature lookup failed; falling back to base LTV", zap.Error(ferr))
			features = nil
		}
		for _, cid := range conditionIDs {
			feat, ok := features[cid]
			var res *underwriting.LTVResult
			if !ok {
				res = s.ltvEngine.FallbackResult()
			} else {
				r, err := s.ltvEngine.ComputeDynamicLTV(ctx, feat)
				if err != nil {
					s.log.Warn("quotes: dynamic LTV failed; using fallback",
						zap.String("conditionID", cid), zap.Error(err))
					res = s.ltvEngine.FallbackResult()
				} else {
					res = r
				}
			}
			byCondition[cid] = underwriting.LegLTV{
				ConditionID: cid,
				FloorBps:    int64(res.FloorLTVBPS),
				RiskBps:     int64(res.RiskLTVBPS),
			}
			perConditionCtx = append(perConditionCtx, LTVPerCondCtx{
				ConditionID:    cid,
				FloorLTVBPS:    res.FloorLTVBPS,
				RiskLTVBPS:     res.RiskLTVBPS,
				BaseFloorBPS:   res.BaseFloorLTVBPS,
				BaseRiskBPS:    res.BaseRiskLTVBPS,
				HardCapApplied: res.HardCapApplied,
				FallbackUsed:   res.FallbackUsed,
				Explanation:    res.ExplanationText,
			})
			decisionRows = append(decisionRows, underwriting.LTVDecisionRow{
				ConditionID: cid,
				Result:      res,
			})
			if res.ExplanationText != "" {
				explanationLines = append(explanationLines, res.ExplanationText)
			}
		}
	}

	borrowBase, breakdown, effectiveBPS := underwriting.ComputeBorrowBaseDynamic(legs, byCondition, defaultLTV)
	if principal.Cmp(borrowBase) > 0 {
		return nil, fmt.Errorf("quotes: principal %s exceeds borrow base %s", principal, borrowBase)
	}

	floorShare := underwriting.FloorShareBps(breakdown)
	isKalshi := snap.Source == "kalshi"
	fee, _ := underwriting.ComputeFee(principal, floorShare, term, isKalshi, s.feeCfg)
	debt := underwriting.DebtAtMaturity(principal, fee)

	// Build the on-chain bundle from the snapshot's allowlisted legs.
	bundle, err := buildBundle(snap)
	if err != nil {
		return nil, err
	}
	bundleHash := ethutil.HashCollateralBundle(bundle.legs)

	// Generate a nonce.
	var nonce [32]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return nil, err
	}

	// Settlement asset defaults to the chain client's known asset.
	settlement := s.chain.SettlementAsset
	if req.SettlementAsset != "" && common.IsHexAddress(req.SettlementAsset) {
		settlement = common.HexToAddress(req.SettlementAsset)
	}

	expires := now + int64(policy.QuoteValiditySeconds)
	q := signer.Quote{
		Borrower:        common.HexToAddress(borrower),
		Principal:       principal.BigInt(),
		Fee:             fee.BigInt(),
		DebtAtMaturity:  debt.BigInt(),
		MaturityTs:      uint64(req.MaturityTs),
		ExpiresAt:       uint64(expires),
		CollateralHash:  bundleHash,
		PolicyVersion:   policy.PolicyVersion,
		Nonce:           nonce,
		SettlementAsset: settlement,
	}
	digest := signer.Digest(s.domain, q)
	sig, err := s.signer.Sign(digest)
	if err != nil {
		return nil, fmt.Errorf("quotes: sign: %w", err)
	}

	quoteID := uuid.NewString()
	bundleJSON, _ := json.Marshal(bundle.entries)

	if _, err := s.db.Exec(ctx, `
        INSERT INTO quotes
            (quote_id, borrower, snapshot_id, principal_atomic, fee_atomic, debt_at_maturity,
             collateral_hash, policy_version, nonce, maturity_ts, expires_at, settlement_asset,
             digest_hex, signature_hex, bundle_json, state)
        VALUES ($1,$2,$3,$4::numeric,$5::numeric,$6::numeric,$7,$8,$9,$10,$11,$12,$13,$14,$15,'pending')`,
		quoteID, borrower, req.SnapshotID,
		principal.AtomicString(), fee.AtomicString(), debt.AtomicString(),
		ethutil.Bytes32ToHex(bundleHash), policy.PolicyVersion, "0x"+hex.EncodeToString(nonce[:]),
		req.MaturityTs, expires, strings.ToLower(settlement.Hex()),
		"0x"+hex.EncodeToString(digest[:]), "0x"+hex.EncodeToString(sig), bundleJSON); err != nil {
		return nil, fmt.Errorf("quotes: persist: %w", err)
	}

	// Persist LTV decisions — best-effort, never block the quote on this.
	if s.featureStore != nil && len(decisionRows) > 0 {
		for i := range decisionRows {
			decisionRows[i].QuoteID = quoteID
		}
		if perr := s.featureStore.PersistLTVDecisions(ctx, decisionRows); perr != nil {
			s.log.Warn("quotes: persist LTV decisions", zap.Error(perr))
		}
	}

	return &QuoteResponse{
		QuoteID:          quoteID,
		Borrower:         borrower,
		PrincipalAtomic:  principal.AtomicString(),
		FeeAtomic:        fee.AtomicString(),
		DebtAtMaturity:   debt.AtomicString(),
		CollateralHash:   ethutil.Bytes32ToHex(bundleHash),
		PolicyVersion:    policy.PolicyVersion,
		Nonce:            "0x" + hex.EncodeToString(nonce[:]),
		MaturityTs:       req.MaturityTs,
		ExpiresAt:        expires,
		SettlementAsset:  strings.ToLower(settlement.Hex()),
		DigestHex:        "0x" + hex.EncodeToString(digest[:]),
		SignatureHex:     "0x" + hex.EncodeToString(sig),
		Bundle:           bundle.entries,
		State:            "pending",
		BorrowBaseAtomic: borrowBase.AtomicString(),
		EffectiveLTVBPS:  effectiveBPS,
		LTVPerCondition:  perConditionCtx,
		LTVExplanation:   joinUniqueExplanations(explanationLines),
	}, nil
}

// snapshotToLegs reconstitutes underwriting.PositionLeg from the persisted
// snapshot rows so dynamic LTV can be applied per condition.
func snapshotToLegs(snap *portfolio.Snapshot) ([]underwriting.PositionLeg, []string) {
	legs := make([]underwriting.PositionLeg, 0, len(snap.Legs))
	cids := make([]string, 0, len(snap.Legs))
	for _, l := range snap.Legs {
		yes, _ := money.FromAtomicString(l.YesBalanceAtomic)
		no, _ := money.FromAtomicString(l.NoBalanceAtomic)
		var residualPrice money.Atomic
		if l.ResidualPriceAtomic != "" {
			rp, perr := money.FromAtomicString(l.ResidualPriceAtomic)
			if perr == nil {
				residualPrice = rp
			}
		}
		src := underwriting.PositionSource(l.Source)
		if src == "" {
			src = underwriting.PositionSource(snap.Source)
		}
		legs = append(legs, underwriting.PositionLeg{
			ConditionID:         l.ConditionID,
			YesTokenID:          l.YesTokenID,
			NoTokenID:           l.NoTokenID,
			YesAtomic:           yes,
			NoAtomic:            no,
			Source:              src,
			IsAllowlisted:       l.IsAllowlisted,
			ResidualPriceAtomic: residualPrice,
			UnsupportedReason:   l.UnsupportedReason,
			MarketTitle:         l.MarketTitle,
		})
		if l.IsAllowlisted && l.ConditionID != "" {
			cids = append(cids, l.ConditionID)
		}
	}
	return legs, cids
}

// Get returns a previously created quote.
func (s *Service) Get(ctx context.Context, quoteID string) (*QuoteResponse, error) {
	row := s.db.QueryRow(ctx, `
        SELECT quote_id, borrower, principal_atomic::text, fee_atomic::text, debt_at_maturity::text,
               collateral_hash, policy_version, nonce, maturity_ts, expires_at, settlement_asset,
               digest_hex, signature_hex, bundle_json, state
          FROM quotes WHERE quote_id = $1`, quoteID)
	q := &QuoteResponse{}
	var bundleRaw []byte
	if err := row.Scan(&q.QuoteID, &q.Borrower, &q.PrincipalAtomic, &q.FeeAtomic, &q.DebtAtMaturity,
		&q.CollateralHash, &q.PolicyVersion, &q.Nonce, &q.MaturityTs, &q.ExpiresAt, &q.SettlementAsset,
		&q.DigestHex, &q.SignatureHex, &bundleRaw, &q.State); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(bundleRaw, &q.Bundle); err != nil {
		return nil, err
	}
	if q.State == "pending" && time.Now().Unix() > q.ExpiresAt {
		q.State = "expired"
		// best-effort lazy expiry
		_, _ = s.db.Exec(ctx, `UPDATE quotes SET state='expired' WHERE quote_id=$1 AND state='pending'`, quoteID)
	}
	return q, nil
}

// MarkConsumed flips state to consumed (called by reconciler on LoanOpened).
func (s *Service) MarkConsumed(ctx context.Context, quoteID, txHash string) error {
	_, err := s.db.Exec(ctx, `
        UPDATE quotes
           SET state='consumed', consumed_at = now(), consumed_tx_hash = $2
         WHERE quote_id = $1`, quoteID, txHash)
	return err
}

// FindByCollateralHash supports the reconciler matching LoanOpened.quoteHash to
// a stored quote when the loanId-quoteHash relation isn't available off-chain.
func (s *Service) FindByDigest(ctx context.Context, digestHex string) (string, error) {
	var quoteID string
	err := s.db.QueryRow(ctx,
		`SELECT quote_id::text FROM quotes WHERE digest_hex = $1 ORDER BY created_at DESC LIMIT 1`,
		strings.ToLower(digestHex)).Scan(&quoteID)
	return quoteID, err
}

// CollateralLegsForQuote maps the quote's snapshot legs into loan_collateral rows.
func (s *Service) CollateralLegsForQuote(ctx context.Context, quoteID string) ([]loans.CollateralLeg, string, error) {
	var snapshotID, collateralHash string
	err := s.db.QueryRow(ctx,
		`SELECT snapshot_id::text, collateral_hash FROM quotes WHERE quote_id = $1`,
		quoteID).Scan(&snapshotID, &collateralHash)
	if err != nil {
		return nil, "", err
	}
	snap, err := s.portfolio.LoadSnapshot(ctx, snapshotID)
	if err != nil {
		return nil, "", err
	}
	legs := make([]loans.CollateralLeg, 0, len(snap.Legs))
	for _, l := range snap.Legs {
		if !l.IsAllowlisted {
			continue
		}
		yes, _ := money.FromAtomicString(l.YesBalanceAtomic)
		no, _ := money.FromAtomicString(l.NoBalanceAtomic)
		decomposed := underwriting.DecomposeLeg(underwriting.PositionLeg{
			ConditionID: l.ConditionID,
			YesAtomic:   yes,
			NoAtomic:    no,
			Source:      underwriting.PositionSource(l.Source),
		})
		legs = append(legs, loans.CollateralLeg{
			ConditionID:      l.ConditionID,
			MarketTitle:      l.MarketTitle,
			YesTokenID:       l.YesTokenID,
			NoTokenID:        l.NoTokenID,
			YesQtyAtomic:     l.YesBalanceAtomic,
			NoQtyAtomic:      l.NoBalanceAtomic,
			FloorPairsAtomic: decomposed.Floor.AtomicString(),
			ResidualAtomic:   decomposed.Risk.AtomicString(),
			ResidualSide:     decomposed.ResidualSide,
			Source:           l.Source,
		})
	}
	return legs, collateralHash, nil
}

// ───────────────  helpers  ───────────────

type bundle struct {
	entries []QuoteBundleEntry
	legs    []ethutil.Leg
}

// buildBundle constructs the on-chain (tokenId, amount) bundle in the
// canonical order (ascending tokenId) used by the LoanManager.
//
// V1: collateral is the FULL portfolio of allowlisted legs. We pull both YES
// and NO sides into the vault because the floor pair must be locked together.
func buildBundle(snap *portfolio.Snapshot) (*bundle, error) {
	var legs []ethutil.Leg
	var entries []QuoteBundleEntry
	for _, l := range snap.Legs {
		if !l.IsAllowlisted {
			continue
		}
		yesQty, _ := new(big.Int).SetString(l.YesBalanceAtomic, 10)
		noQty, _ := new(big.Int).SetString(l.NoBalanceAtomic, 10)
		yesId, _ := new(big.Int).SetString(l.YesTokenID, 10)
		noId, _ := new(big.Int).SetString(l.NoTokenID, 10)
		if yesQty.Sign() > 0 {
			legs = append(legs, ethutil.Leg{TokenID: yesId, Amount: yesQty})
			entries = append(entries, QuoteBundleEntry{TokenID: l.YesTokenID, Amount: yesQty.String()})
		}
		if noQty.Sign() > 0 {
			legs = append(legs, ethutil.Leg{TokenID: noId, Amount: noQty})
			entries = append(entries, QuoteBundleEntry{TokenID: l.NoTokenID, Amount: noQty.String()})
		}
	}
	if len(legs) == 0 {
		return nil, errors.New("quotes: empty allowlisted bundle")
	}
	return &bundle{entries: entries, legs: legs}, nil
}

func normaliseAddr(s string) (string, error) {
	if !common.IsHexAddress(s) {
		return "", errors.New("invalid address")
	}
	return strings.ToLower(common.HexToAddress(s).Hex()), nil
}

// joinUniqueExplanations collapses identical per-condition lines so the UI
// does not repeat the same fallback text once per market.
func joinUniqueExplanations(lines []string) string {
	if len(lines) == 0 {
		return ""
	}
	seen := make(map[string]struct{}, len(lines))
	unique := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if _, ok := seen[line]; ok {
			continue
		}
		seen[line] = struct{}{}
		unique = append(unique, line)
	}
	return strings.Join(unique, " · ")
}
