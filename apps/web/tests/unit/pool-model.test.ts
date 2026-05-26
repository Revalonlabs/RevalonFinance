import { describe, expect, it } from 'vitest';

import type { LenderPosition, PoolStats } from '@revalon/types';

import { LenderPositionModel, PoolModel } from '@/lib/models/pool';

function makePoolStats(p: Partial<PoolStats> = {}): PoolStats {
  return {
    totalDepositsAtomic: '1000000000', // 1000 USDC
    totalLenderAssetsAtomic: '1000000000',
    deployedCapitalAtomic: '500000000',
    reserveFundAtomic: '50000000',
    exchangeRate: '1.05',
    apyBps: 625,
    utilisationBps: 5000,
    trailing30dApyBps: 580,
    zone: 'optimal',
    withdrawalQueueDepthAtomic: '0',
    reserveTopupBudgetAtomic: '0',
    ...p,
  };
}

describe('PoolModel', () => {
  it('formats APY + utilisation as percentages', () => {
    const p = new PoolModel(makePoolStats({ apyBps: 1250, utilisationBps: 8500 }));
    expect(p.apyPct).toBe('12.50%');
    expect(p.utilisationPct).toBe('85.00%');
  });

  it('classifies zone health', () => {
    expect(new PoolModel(makePoolStats({ zone: 'optimal' })).isHealthy).toBe(true);
    expect(new PoolModel(makePoolStats({ zone: 'critical' })).isCritical).toBe(true);
    expect(new PoolModel(makePoolStats({ zone: 'emergency' })).isCritical).toBe(true);
    expect(new PoolModel(makePoolStats({ zone: 'idle' })).isHealthy).toBe(true);
  });

  it('exposes typed Money values', () => {
    const p = new PoolModel(makePoolStats());
    expect(p.totalDeposits.format()).toBe('1,000.00');
    expect(p.reserveFund.format()).toBe('50.00');
  });
});

describe('LenderPositionModel', () => {
  function makePosition(p: Partial<LenderPosition> = {}): LenderPosition {
    return {
      address: '0xab',
      rlUsdcBalanceAtomic: '100000000',
      usdcDepositedAtomic: '100000000',
      costBasisAtomic: '100000000',
      currentUsdcValueAtomic: '105000000',
      yieldEarnedAtomic: '5000000',
      exchangeRate: '1.05',
      lastUpdatedAt: Date.now() / 1000,
      ...p,
    };
  }

  it('computes yield percentage off cost basis', () => {
    const pos = new LenderPositionModel(makePosition());
    expect(pos.yieldPct).toBeCloseTo(5, 2);
  });

  it('returns 0 yield when cost basis is zero', () => {
    const pos = new LenderPositionModel(
      makePosition({ costBasisAtomic: '0', yieldEarnedAtomic: '0' }),
    );
    expect(pos.yieldPct).toBe(0);
  });

  it('flags inactive when rlUSDC balance is zero', () => {
    expect(new LenderPositionModel(makePosition({ rlUsdcBalanceAtomic: '0' })).isActive).toBe(
      false,
    );
    expect(new LenderPositionModel(makePosition({ rlUsdcBalanceAtomic: '1' })).isActive).toBe(true);
  });
});
