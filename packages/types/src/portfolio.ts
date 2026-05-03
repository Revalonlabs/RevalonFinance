import type { AtomicAmount } from './money';
import type { CollateralSource } from './loan';

export interface PositionLeg {
  conditionId: string;
  marketTitle?: string;
  yesTokenId: string;
  noTokenId: string;
  yesBalanceAtomic: AtomicAmount;
  noBalanceAtomic: AtomicAmount;
  floorPairsAtomic: AtomicAmount; // min(yes, no)
  residualAtomic: AtomicAmount;   // |yes - no|
  residualSide: 'YES' | 'NO' | 'NONE';
  source: CollateralSource;
  isAllowlisted: boolean;
  /** Reason a market is unsupported, e.g. "not_allowlisted", "perpetual", "resolved". */
  unsupportedReason?: string;
  /** Last price for the residual side, in atomic USDC per contract (for residual valuation). */
  residualPriceAtomic?: AtomicAmount;
}

export interface FloorBreakdown {
  /** Total USDC value of merge-able pairs (floor) across all legs. */
  floorAtomic: AtomicAmount;
  /** Total USDC value of directional residual at last price. */
  riskAtomic: AtomicAmount;
  /** USDC value of unsupported positions (perps, non-allowlisted markets). */
  unsupportedAtomic: AtomicAmount;
  /** Borrowable base = floor × ltvFloor + risk × ltvRisk (ltv applied bps). */
  borrowableNowAtomic: AtomicAmount;
}

export interface PortfolioSnapshot {
  snapshotId: string;
  address: string;
  source: CollateralSource;
  observedBlock?: number;
  observedAtUnix: number;
  legs: PositionLeg[];
  breakdown: FloorBreakdown;
  /** keccak256 hash of the canonical position bundle for replay protection. */
  snapshotHash: string;
  breakdownHash: string;
  policyVersion: number;
}
