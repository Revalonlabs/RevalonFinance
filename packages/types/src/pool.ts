import type { AtomicAmount } from './money';

export interface PoolStats {
  totalDepositsAtomic: AtomicAmount;
  /** NAV backing rlUSDC — denominator for utilisation (matches on-chain). */
  totalLenderAssetsAtomic: AtomicAmount;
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
  /** Net USDC from indexed deposit/withdraw events (ledger). */
  usdcDepositedAtomic: AtomicAmount;
  /** USDC cost basis for current rlUSDC at weighted entry exchange rate.
   *  Zero (and `indexerSynced=false`) when the on-chain rlUSDC balance does
   *  not match the indexed deposit ledger — UI must render "—" in that case. */
  costBasisAtomic: AtomicAmount;
  currentUsdcValueAtomic: AtomicAmount;
  yieldEarnedAtomic: AtomicAmount;
  /** Current exchange rate at read time. */
  exchangeRate: string;
  lastUpdatedAt: number;
  /** True iff chain `balanceOf(lender)` matches the indexed event ledger.
   *  False signals a missed Deposited/Withdrawn event; cost basis & yield
   *  cannot be computed and the UI should show "—" + a drift banner. */
  indexerSynced: boolean;
}

export interface ApyDataPoint {
  ts: number;
  apyBps: number;
  exchangeRate: string;
  utilisationBps: number;
}
