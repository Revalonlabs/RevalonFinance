import type { AtomicAmount } from './money';

export type LiquidationStepType = 'merge' | 'redeem' | 'residual_sale';
export type LiquidationStepState = 'pending' | 'executing' | 'succeeded' | 'failed' | 'skipped';
export type LiquidationPlanState =
  | 'draft'
  | 'approved'
  | 'opened'
  | 'executing'
  | 'finalised'
  | 'aborted'
  | 'closed_bad_debt';

export interface LiquidationStep {
  stepNo: number;
  stepType: LiquidationStepType;
  conditionId: string;
  qtyAtomic: AtomicAmount;
  expectedRecoveryAtomic: AtomicAmount;
  actualRecoveryAtomic?: AtomicAmount;
  state: LiquidationStepState;
  executedTxHash?: string;
  notes?: string;
}

export interface LiquidationPlan {
  planId: string;
  loanId: string;
  state: LiquidationPlanState;
  requiredRecoveryAtomic: AtomicAmount;
  expectedFloorRecoveryAtomic: AtomicAmount;
  expectedResidualRecoveryAtomic: AtomicAmount;
  /** Estimated recovery for a naive sell-all-at-mid liquidation, used as benchmark. */
  naiveBenchmarkAtomic: AtomicAmount;
  steps: LiquidationStep[];
  createdAt: number;
  approvedAt?: number;
  finalisedAt?: number;
  surplusReturnedAtomic?: AtomicAmount;
  shortfallAtomic?: AtomicAmount;

  /** Recorded once the executor PlanOpened event is observed. */
  borrowerAddress?: string;
  outstandingDebtAtomic?: AtomicAmount;
  /** Flat ops fee deducted on every executed plan (default: 0.50 USDC). */
  opsFlatFeeAtomic?: AtomicAmount;
  /** Additional % fee taken from residual sale proceeds (bps). */
  opsResidualPctBps?: number;
  /** Running totals while the plan executes. */
  recoveredFloorAtomic?: AtomicAmount;
  residualUsdcAtomic?: AtomicAmount;
  /** Final fee deducted by closeLiquidated. */
  opsFeeChargedAtomic?: AtomicAmount;
  /** Lender NAV haircut applied via RelayLendingPool.absorbBadDebt. */
  lenderHaircutAtomic?: AtomicAmount;
  /** True when the plan closed in shortfall. */
  badDebt?: boolean;
  /** Whether UMA had resolved the underlying market when openPlan ran. */
  umaResolvedAtPlan?: boolean;
  /** Strategy classifier — 'merge_only' | 'redeem' | 'mixed'. */
  pathChosen?: 'merge_only' | 'redeem' | 'mixed';
  /** Tx hashes for the on-chain openPlan and finalize transactions. */
  openedTxHash?: string;
  finalisedTxHash?: string;
}
