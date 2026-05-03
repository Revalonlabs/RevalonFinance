import type { AtomicAmount } from './money';

export interface PoolStats {
  totalDepositsAtomic: AtomicAmount;
  deployedCapitalAtomic: AtomicAmount;
  reserveFundAtomic: AtomicAmount;
  /** rlUSDC / USDC, scaled by 1e18 in contract — exposed as decimal string. */
  exchangeRate: string;
  apyBps: number;
  utilisationBps: number;
  /** Trailing 30-day APY for /earn chart. */
  trailing30dApyBps: number;
  zone: 'idle' | 'optimal' | 'high' | 'critical' | 'emergency';
  withdrawalQueueDepthAtomic: AtomicAmount;
  reserveTopupBudgetAtomic: AtomicAmount;
}

export interface LenderPosition {
  address: string;
  rlUsdcBalanceAtomic: AtomicAmount;
  usdcDepositedAtomic: AtomicAmount;
  currentUsdcValueAtomic: AtomicAmount;
  yieldEarnedAtomic: AtomicAmount;
  /** Current exchange rate at read time. */
  exchangeRate: string;
  lastUpdatedAt: number;
}

export interface ApyDataPoint {
  ts: number;
  apyBps: number;
  exchangeRate: string;
  utilisationBps: number;
}
