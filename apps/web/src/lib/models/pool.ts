/**
 * PoolModel — domain entity for pool stats and lender positions.
 *
 * Mirrors the LoanModel pattern: hide string-typed atomic units behind typed
 * accessors that return `Money`. Used by /earn pages.
 */
import type { LenderPosition, PoolStats } from '@revalon/types';

import { Money } from './money';

export class PoolModel {
  constructor(public readonly dto: PoolStats) {}

  get totalDeposits(): Money {
    return Money.fromAtomic(this.dto.totalDepositsAtomic);
  }
  get totalLenderAssets(): Money {
    return Money.fromAtomic(this.dto.totalLenderAssetsAtomic);
  }
  get deployedCapital(): Money {
    return Money.fromAtomic(this.dto.deployedCapitalAtomic);
  }
  get reserveFund(): Money {
    return Money.fromAtomic(this.dto.reserveFundAtomic);
  }
  get withdrawalQueueDepth(): Money {
    return Money.fromAtomic(this.dto.withdrawalQueueDepthAtomic);
  }
  get reserveTopupBudget(): Money {
    return Money.fromAtomic(this.dto.reserveTopupBudgetAtomic);
  }

  /** APY as float (0.0625 = 6.25%) — display-only. */
  get apy(): number {
    return this.dto.apyBps / 10_000;
  }
  get apyPct(): string {
    return `${(this.dto.apyBps / 100).toFixed(2)}%`;
  }
  get trailing30dApyPct(): string {
    return `${(this.dto.trailing30dApyBps / 100).toFixed(2)}%`;
  }

  get utilisation(): number {
    return this.dto.utilisationBps / 10_000;
  }
  get utilisationPct(): string {
    return `${(this.dto.utilisationBps / 100).toFixed(2)}%`;
  }

  get zone(): PoolStats['zone'] {
    return this.dto.zone;
  }
  get zoneLabel(): string {
    const labels: Record<PoolStats['zone'], string> = {
      idle: 'Idle',
      optimal: 'Optimal',
      high: 'High utilisation',
      critical: 'Critical',
      emergency: 'Emergency',
    };
    return labels[this.dto.zone];
  }
  get isHealthy(): boolean {
    return this.dto.zone === 'idle' || this.dto.zone === 'optimal';
  }
  get isCritical(): boolean {
    return this.dto.zone === 'critical' || this.dto.zone === 'emergency';
  }
}

export class LenderPositionModel {
  constructor(public readonly dto: LenderPosition) {}

  get address(): string {
    return this.dto.address;
  }
  get rlUsdcBalance(): Money {
    return Money.fromAtomic(this.dto.rlUsdcBalanceAtomic);
  }
  get usdcDeposited(): Money {
    return Money.fromAtomic(this.dto.usdcDepositedAtomic);
  }
  get costBasis(): Money {
    return Money.fromAtomic(this.dto.costBasisAtomic);
  }
  get currentValue(): Money {
    return Money.fromAtomic(this.dto.currentUsdcValueAtomic);
  }
  get yieldEarned(): Money {
    return Money.fromAtomic(this.dto.yieldEarnedAtomic);
  }
  get exchangeRate(): number {
    const n = parseFloat(this.dto.exchangeRate);
    return Number.isFinite(n) ? n : 1;
  }
  get isActive(): boolean {
    return this.rlUsdcBalance.isPositive();
  }

  /** False when chain rlBalance disagrees with the indexed deposit ledger:
   *  cost basis & yield are not reliable and UI should render "—". Treat
   *  undefined as true for back-compat with older API payloads. */
  get indexerSynced(): boolean {
    return this.dto.indexerSynced !== false;
  }

  /** Yield as a percentage of cost basis. */
  get yieldPct(): number {
    if (this.costBasis.isZero()) return 0;
    return this.yieldEarned.divToNumber(this.costBasis) * 100;
  }
}
