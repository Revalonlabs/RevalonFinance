// Package portfolio reads on-chain (CTF) and off-chain (Kalshi) positions and
// classifies them into floor / risk / unsupported per the underwriting policy.
package portfolio

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"go.uber.org/zap"

	"github.com/revalon/api/internal/contracts"
	"github.com/revalon/api/internal/db"
	"github.com/revalon/api/internal/markets"
	"github.com/revalon/api/internal/underwriting"
	"github.com/revalon/api/pkg/money"
)

// Service builds portfolio snapshots.
type Service struct {
	chain    *contracts.Client
	markets  *markets.Store
	db       *db.Pool
	log      *zap.Logger
}

func NewService(chain *contracts.Client, m *markets.Store, p *db.Pool, log *zap.Logger) *Service {
	return &Service{chain: chain, markets: m, db: p, log: log}
}

// PolymarketSnapshot reads CTF balances for every allowlisted Polymarket market
// and classifies the result.
type Snapshot struct {
	SnapshotID    string                  `json:"snapshotId"`
	Address       string                  `json:"address"`
	Source        string                  `json:"source"`
	ObservedBlock uint64                  `json:"observedBlock"`
	ObservedAt    int64                   `json:"observedAtUnix"`
	Legs          []SnapshotLeg           `json:"legs"`
	Breakdown     SnapshotBreakdown       `json:"breakdown"`
	SnapshotHash  string                  `json:"snapshotHash"`
	BreakdownHash string                  `json:"breakdownHash"`
	PolicyVersion uint64                  `json:"policyVersion"`
}

type SnapshotLeg struct {
	ConditionID         string `json:"conditionId"`
	MarketTitle         string `json:"marketTitle,omitempty"`
	YesTokenID          string `json:"yesTokenId"`
	NoTokenID           string `json:"noTokenId"`
	YesBalanceAtomic    string `json:"yesBalanceAtomic"`
	NoBalanceAtomic     string `json:"noBalanceAtomic"`
	FloorPairsAtomic    string `json:"floorPairsAtomic"`
	ResidualAtomic      string `json:"residualAtomic"`
	ResidualSide        string `json:"residualSide"`
	Source              string `json:"source"`
	IsAllowlisted       bool   `json:"isAllowlisted"`
	UnsupportedReason   string `json:"unsupportedReason,omitempty"`
	ResidualPriceAtomic string `json:"residualPriceAtomic,omitempty"`
}

type SnapshotBreakdown struct {
	FloorAtomic        string `json:"floorAtomic"`
	RiskAtomic         string `json:"riskAtomic"`
	UnsupportedAtomic  string `json:"unsupportedAtomic"`
	BorrowableNowAtomic string `json:"borrowableNowAtomic"`
}

// FetchPolymarket reads on-chain ERC-1155 balances for every allowlisted market
// against the borrower's wallet, then classifies via the underwriting package.
func (s *Service) FetchPolymarket(ctx context.Context, addr string, ltv underwriting.LTVParams, policyVersion uint64) (*Snapshot, error) {
	addr = strings.ToLower(addr)
	if !common.IsHexAddress(addr) {
		return nil, fmt.Errorf("portfolio: bad address %q", addr)
	}
	owner := common.HexToAddress(addr)

	mkts, err := s.markets.ListActive(ctx, "polymarket")
	if err != nil {
		return nil, fmt.Errorf("portfolio: list markets: %w", err)
	}
	if len(mkts) == 0 {
		// Empty allowlist — return zero portfolio rather than failing.
		return s.emptySnapshot(addr, "polymarket", policyVersion), nil
	}

	owners := make([]common.Address, 0, len(mkts)*2)
	tokenIDs := make([]*big.Int, 0, len(mkts)*2)
	for _, m := range mkts {
		yId, _ := new(big.Int).SetString(m.YesTokenID, 10)
		nId, _ := new(big.Int).SetString(m.NoTokenID, 10)
		owners = append(owners, owner, owner)
		tokenIDs = append(tokenIDs, yId, nId)
	}

	balances, err := s.chain.BatchBalanceOfCTF(ctx, owners, tokenIDs)
	if err != nil {
		return nil, fmt.Errorf("portfolio: batch balanceOf: %w", err)
	}

	legs := make([]underwriting.PositionLeg, 0, len(mkts))
	uiLegs := make([]SnapshotLeg, 0, len(mkts))
	for i, m := range mkts {
		yesBal := money.FromBigInt(balances[i*2])
		noBal := money.FromBigInt(balances[i*2+1])
		if yesBal.IsZero() && noBal.IsZero() {
			continue
		}
		leg := underwriting.PositionLeg{
			ConditionID:         m.ConditionID,
			MarketTitle:         m.Title,
			YesTokenID:          m.YesTokenID,
			NoTokenID:           m.NoTokenID,
			YesAtomic:           yesBal,
			NoAtomic:            noBal,
			Source:              underwriting.SourcePolymarket,
			IsAllowlisted:       true,
			ResidualPriceAtomic: money.MustFromAtomicString("500000"), // 0.5 USDC default — overridden by oracle in V1 hardening
		}
		decomp := underwriting.DecomposeLeg(leg)
		legs = append(legs, leg)
		uiLegs = append(uiLegs, SnapshotLeg{
			ConditionID:         leg.ConditionID,
			MarketTitle:         leg.MarketTitle,
			YesTokenID:          leg.YesTokenID,
			NoTokenID:           leg.NoTokenID,
			YesBalanceAtomic:    leg.YesAtomic.AtomicString(),
			NoBalanceAtomic:     leg.NoAtomic.AtomicString(),
			FloorPairsAtomic:    decomp.Floor.AtomicString(),
			ResidualAtomic:      decomp.Risk.AtomicString(),
			ResidualSide:        decomp.ResidualSide,
			Source:              "polymarket",
			IsAllowlisted:       true,
			ResidualPriceAtomic: leg.ResidualPriceAtomic.AtomicString(),
		})
	}

	breakdown := underwriting.DecomposePortfolio(legs)
	borrowable := underwriting.ComputeBorrowBase(breakdown, ltv)

	block, _ := s.chain.BlockNumber(ctx)
	snap := &Snapshot{
		Address:       addr,
		Source:        "polymarket",
		ObservedBlock: block,
		ObservedAt:    time.Now().Unix(),
		Legs:          uiLegs,
		Breakdown: SnapshotBreakdown{
			FloorAtomic:         breakdown.Floor.AtomicString(),
			RiskAtomic:          breakdown.Risk.AtomicString(),
			UnsupportedAtomic:   breakdown.Unsupported.AtomicString(),
			BorrowableNowAtomic: borrowable.AtomicString(),
		},
		PolicyVersion: policyVersion,
	}
	snap.SnapshotHash = underwriting.HashSnapshot(addr, underwriting.SourcePolymarket, policyVersion, legs)
	snap.BreakdownHash = underwriting.HashBreakdown(breakdown, ltv)
	return snap, nil
}

// PersistSnapshot inserts the snapshot into the DB and returns the assigned UUID.
func (s *Service) PersistSnapshot(ctx context.Context, snap *Snapshot) (string, error) {
	legsJSON, err := json.Marshal(snap.Legs)
	if err != nil {
		return "", err
	}
	var snapshotID string
	err = s.db.QueryRow(ctx, `
        INSERT INTO portfolio_snapshots
            (address, source, floor_atomic, risk_atomic, unsupported_atomic, borrowable_atomic,
             snapshot_hash, breakdown_hash, observed_block, observed_at_unix, legs_json, policy_version)
        VALUES ($1,$2,$3::numeric,$4::numeric,$5::numeric,$6::numeric,$7,$8,$9,$10,$11,$12)
        RETURNING snapshot_id`,
		snap.Address, snap.Source,
		snap.Breakdown.FloorAtomic, snap.Breakdown.RiskAtomic,
		snap.Breakdown.UnsupportedAtomic, snap.Breakdown.BorrowableNowAtomic,
		snap.SnapshotHash, snap.BreakdownHash,
		nullableUint64(snap.ObservedBlock), snap.ObservedAt,
		legsJSON, snap.PolicyVersion).Scan(&snapshotID)
	if err != nil {
		return "", err
	}
	snap.SnapshotID = snapshotID
	return snapshotID, nil
}

// LoadSnapshot reads a snapshot back from the DB.
func (s *Service) LoadSnapshot(ctx context.Context, snapshotID string) (*Snapshot, error) {
	row := s.db.QueryRow(ctx, `
        SELECT snapshot_id, address, source,
               floor_atomic::text, risk_atomic::text, unsupported_atomic::text, borrowable_atomic::text,
               snapshot_hash, breakdown_hash, COALESCE(observed_block, 0), observed_at_unix,
               legs_json, policy_version
          FROM portfolio_snapshots WHERE snapshot_id = $1`, snapshotID)

	snap := &Snapshot{}
	var legsRaw []byte
	if err := row.Scan(
		&snap.SnapshotID, &snap.Address, &snap.Source,
		&snap.Breakdown.FloorAtomic, &snap.Breakdown.RiskAtomic,
		&snap.Breakdown.UnsupportedAtomic, &snap.Breakdown.BorrowableNowAtomic,
		&snap.SnapshotHash, &snap.BreakdownHash, &snap.ObservedBlock, &snap.ObservedAt,
		&legsRaw, &snap.PolicyVersion,
	); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(legsRaw, &snap.Legs); err != nil {
		return nil, err
	}
	return snap, nil
}

// ConditionIDFromHex parses a 0x-prefixed bytes32.
func ConditionIDFromHex(s string) ([32]byte, error) {
	var out [32]byte
	clean := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(s)), "0x")
	if len(clean) != 64 {
		return out, fmt.Errorf("portfolio: bad bytes32 %q", s)
	}
	b, err := hex.DecodeString(clean)
	if err != nil {
		return out, err
	}
	copy(out[:], b)
	return out, nil
}

func (s *Service) emptySnapshot(addr, source string, policyVersion uint64) *Snapshot {
	zero := money.Zero()
	snap := &Snapshot{
		Address:    addr,
		Source:     source,
		ObservedAt: time.Now().Unix(),
		Legs:       []SnapshotLeg{},
		Breakdown: SnapshotBreakdown{
			FloorAtomic:         zero.AtomicString(),
			RiskAtomic:          zero.AtomicString(),
			UnsupportedAtomic:   zero.AtomicString(),
			BorrowableNowAtomic: zero.AtomicString(),
		},
		PolicyVersion: policyVersion,
	}
	src := underwriting.SourcePolymarket
	if source == "kalshi" {
		src = underwriting.SourceKalshi
	}
	snap.SnapshotHash = underwriting.HashSnapshot(addr, src, policyVersion, nil)
	snap.BreakdownHash = underwriting.HashBreakdown(underwriting.Breakdown{}, underwriting.LTVParams{})
	return snap
}

func nullableUint64(u uint64) any {
	if u == 0 {
		return nil
	}
	return int64(u)
}
