import type { AtomicAmount } from './money';

/**
 * Full borrower-facing loan state machine. Mirrors RelayLoanManager.LoanState
 * plus a UI-only `closed_bad_debt` alias for liquidated loans that ended in
 * shortfall (lender NAV was reduced by RelayLendingPool.absorbBadDebt).
 *
 * Transitions:
 *   pending  → active
 *   active   → overdue            (markOverdue, post-maturity)
 *   active   → closed_repaid      (repayFullAndClose)
 *   overdue  → closed_repaid      (repayFullAndClose still allowed)
 *   overdue  → liquidation_pending (triggerLiquidation, grace expired)
 *   liquidation_pending → closed_liquidated | closed_bad_debt
 *
 *   liquidation_planned is the legacy alias for liquidation_pending kept
 *   for back-compat with historical events.
 */
export type LoanState =
  | 'pending'
  | 'active'
  | 'overdue'
  | 'liquidation_planned'
  | 'liquidation_pending'
  | 'closed_repaid'
  | 'closed_liquidated'
  | 'closed_bad_debt';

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
  closeReason?: 'repaid' | 'liquidated' | 'expired_dispute' | 'bad_debt';
  openedTxHash?: string;
  closedTxHash?: string;
  /** 0 = unhealthy, 1 = exactly at LTV, >1 = healthy. */
  healthFactor: string; // decimal as string
  collateral: LoanCollateralLeg[];
  collateralHash: string;
  policyVersion: number;

  /**
   * Wall-clock at which the grace window expires (matches
   * RelayLoanManager.LoanRecord.gracePeriodEndsAt). Populated once the loan
   * has entered `overdue`; before that it is undefined.
   */
  gracePeriodEndsAt?: number;
  /** Grace-period length stamped at openLoan (seconds). */
  gracePeriodSeconds?: number;
  /** True when liquidation closed with a shortfall. */
  badDebt?: boolean;
  /** Total USDC the executor recovered from collateral (post-merge/redeem/sale). */
  recoveredUsdcAtomic?: AtomicAmount;
  /** Total ops fee deducted from recovery (flat + residual %). */
  opsFeeAtomic?: AtomicAmount;
  /** Amount returned to the borrower after debt + ops fee. */
  surplusReturnedAtomic?: AtomicAmount;
  /** Lender NAV haircut applied via RelayLendingPool.absorbBadDebt. */
  lenderHaircutAtomic?: AtomicAmount;
  /** Reserve fund draw-down applied during bad-debt absorption. */
  reserveDrawnAtomic?: AtomicAmount;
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

/**
 * Drives the RepayLoanModal UI. Returned by `GET /api/v1/loans/:id/repay-preview`.
 *
 * The backend computes:
 *  - `outstandingDebtAtomic` from the on-chain LoanRecord
 *  - `borrowerBalanceAtomic` / `borrowerAllowanceAtomic` via direct RPC calls
 *  - `repayable` / `blockedReason` from the loan's state machine position
 *  - `inGracePeriod` + `secondsToGraceEnd` for the countdown UI
 *
 * The frontend pipeline is then:
 *  1. If `!hasSufficientBalance` → show "Add USDC" CTA, disable Repay.
 *  2. If `needsApproval` → submit ERC20.approve(loanManager, requiredAllowance)
 *  3. Submit `LoanManager.repayFullAndClose(loanId)`
 *  4. POST the resulting tx hash to /repay-submission so the reconciler can
 *     reconcile faster than the next chain poll.
 */
export interface RepayPreview {
  loanId: string;
  /**
   * Lowercase EOA that opened the loan. The repay tx MUST be sent from this
   * address — RelayLoanManager.repayFullAndClose reverts with `LM: !borrower`
   * otherwise. The UI uses this to pick the correct Privy-linked wallet
   * (MetaMask, embedded, smart wallet) before signing.
   */
  borrowerAddress: string;
  loanState: LoanState;
  outstandingDebtAtomic: AtomicAmount;
  opsFeeAtomic: AtomicAmount;
  totalRepayAtomic: AtomicAmount;
  borrowerBalanceAtomic: AtomicAmount;
  borrowerAllowanceAtomic: AtomicAmount;
  requiredAllowanceAtomic: AtomicAmount;
  needsApproval: boolean;
  hasSufficientBalance: boolean;
  settlementAsset: string;
  vaultAddress: string;
  loanManagerAddress: string;
  repayable: boolean;
  blockedReason?: string;
  inGracePeriod: boolean;
  gracePeriodEndsAt?: number;
  secondsToGraceEnd?: number;
  maturityTs: number;
  nowUnix: number;
}
