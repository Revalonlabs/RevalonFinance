import type { AtomicAmount } from './money';

export type LiquidationStepType = 'merge' | 'redeem' | 'residual_sale';
export type LiquidationStepState =
  | 'pending'
  | 'executing'
  | 'succeeded'
  | 'failed'
  | 'skipped';
export type LiquidationPlanState =
  | 'draft'
  | 'approved'
  | 'executing'
  | 'finalised'
  | 'aborted';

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
}
