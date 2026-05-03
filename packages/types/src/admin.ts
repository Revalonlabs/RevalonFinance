import type { AtomicAmount } from './money';

export type SystemMode = 'NORMAL' | 'QUOTE_PAUSE' | 'BORROW_PAUSE' | 'REPAY_ONLY';

export interface SystemStatus {
  mode: SystemMode;
  policyVersion: number;
  ltvFloorBps: number;
  ltvRiskBps: number;
  ltvKalshiFloorBps: number;
  ltvKalshiRiskBps: number;
  perBorrowerCapAtomic: AtomicAmount;
  globalCapAtomic: AtomicAmount;
  outstandingPrincipalAtomic?: AtomicAmount;
  settlementAsset: 'USDC' | 'pUSD' | string;
  policySigner: string;
  pausedReason?: string;
}

export interface AuditEvent {
  id: number;
  type: string;
  actor: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface MarketAllowlistEntry {
  conditionId: string;
  title: string;
  yesTokenId: string;
  noTokenId: string;
  source: 'polymarket' | 'kalshi';
  status: 'active' | 'paused' | 'resolved';
  maturityTs: number;
  ltvOverrideBps?: number;
  notes?: string;
}
