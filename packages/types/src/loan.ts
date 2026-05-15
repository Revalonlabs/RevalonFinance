import type { AtomicAmount } from './money';

export type LoanState =
  | 'pending'
  | 'active'
  | 'liquidation_planned'
  | 'closed_repaid'
  | 'closed_liquidated';

export type CollateralSource = 'polymarket' | 'kalshi';

export interface LoanCollateralLeg {
  conditionId: string;
  marketTitle?: string;
  yesTokenId: string;
  noTokenId: string;
  yesQtyAtomic: AtomicAmount;
  noQtyAtomic: AtomicAmount;
  /** min(yes, no) × 1 USDC — guaranteed merge floor. */
  floorPairsAtomic: AtomicAmount;
  /** abs(yes − no) — directional risk leg. */
  residualAtomic: AtomicAmount;
  source: CollateralSource;
}

export interface Loan {
  loanId: string;
  borrowerAddress: string;
  state: LoanState;
  principalAtomic: AtomicAmount;
  feeAtomic: AtomicAmount;
  outstandingDebtAtomic: AtomicAmount;
  debtAtMaturityAtomic: AtomicAmount;
  settlementAsset: 'USDC' | 'pUSD';
  /** Unix seconds. */
  openedAt: number;
  maturityTs: number;
  closedAt?: number;
  closeReason?: 'repaid' | 'liquidated' | 'expired_dispute';
  openedTxHash?: string;
  closedTxHash?: string;
  /** 0 = unhealthy, 1 = exactly at LTV, >1 = healthy. */
  healthFactor: string; // decimal as string
  collateral: LoanCollateralLeg[];
  collateralHash: string;
  policyVersion: number;
}

/** openLoan submitted; reconciler has not yet materialised a loans row (or still catching up). */
export interface PendingLoanOpen {
  quoteId: string;
  txHash: string;
  principalAtomic: AtomicAmount;
  debtAtMaturityAtomic: AtomicAmount;
  maturityTs: number;
  submittedAtUnix: number;
}

export interface LoanListResponse {
  loans: Loan[];
  pendingOpens: PendingLoanOpen[];
}

export interface QuoteRequest {
  borrowerAddress: string;
  snapshotId: string;
  principalAtomic: AtomicAmount;
  maturityTs: number;
  settlementAsset?: 'USDC' | 'pUSD';
}

export interface QuoteResponse {
  quoteId: string;
  borrower: string;
  principalAtomic: AtomicAmount;
  feeAtomic: AtomicAmount;
  debtAtMaturityAtomic: AtomicAmount;
  collateralHash: string;
  policyVersion: number;
  nonce: string;
  maturityTs: number;
  expiresAt: number;
  /**
   * Hex address of the ERC-20 settlement token (e.g. pUSD on Amoy testnet).
   * The Go signer encodes this directly into the EIP-712 typed-data tuple, so
   * the frontend must pass it through unchanged when calling
   * RelayLoanManager.openLoan(quote, sig, bundle).
   */
  settlementAsset: string;
  /** EIP-712-typed data digest signed by policy signer. */
  digestHex: string;
  /** ECDSA r,s,v packed signature, hex. */
  signatureHex: string;
  /** Encoded bundle of (yesTokenId, noTokenId, qty) tuples for openLoan call. */
  bundle: Array<{ tokenId: string; amount: AtomicAmount }>;
  state: 'pending' | 'consumed' | 'expired';
  /** Maximum principal the dynamic-LTV engine will allow against the bundle. */
  borrowBaseAtomic: AtomicAmount;
  /** Effective weighted floor LTV across all legs (basis points). */
  effectiveLtvBps: number;
  /** Per-condition LTV breakdown — drives the borrow page tooltip. */
  ltvPerCondition: LTVPerCondition[];
  /** Plain-English explanation of the dynamic LTV decision. */
  ltvExplanation?: string;
}

export interface LTVPerCondition {
  conditionId: string;
  floorLtvBps: number;
  riskLtvBps: number;
  baseFloorBps: number;
  baseRiskBps: number;
  hardCapApplied: boolean;
  fallbackUsed: boolean;
  explanation?: string;
}

export interface RepayPreview {
  loanId: string;
  outstandingDebtAtomic: AtomicAmount;
  opsFeeAtomic: AtomicAmount;
  totalRepayAtomic: AtomicAmount;
  borrowerBalanceAtomic: AtomicAmount;
  requiredAllowanceAtomic: AtomicAmount;
  settlementAsset: 'USDC' | 'pUSD';
}
