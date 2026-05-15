import { describe, expect, it } from 'vitest';
import type { Loan } from '@revalon/types';
import {
  aggregateActiveLoans,
  aggregateVaultCollateral,
  sumAtomic,
  totalPositionValueAtomic,
} from '@/lib/portfolio-dashboard';

const loan: Loan = {
  loanId: '0xabc',
  borrowerAddress: '0x1',
  state: 'active',
  principalAtomic: '100000000',
  feeAtomic: '1000000',
  outstandingDebtAtomic: '101000000',
  debtAtMaturityAtomic: '101000000',
  settlementAsset: 'USDC',
  openedAt: 1,
  maturityTs: 2,
  healthFactor: '1.5',
  collateralHash: '0x',
  policyVersion: 1,
  collateral: [
    {
      conditionId: 'c1',
      yesQtyAtomic: '200000000',
      noQtyAtomic: '100000000',
      floorPairsAtomic: '100000000',
      residualAtomic: '100000000',
      yesTokenId: '1',
      noTokenId: '2',
      source: 'polymarket',
    },
  ],
};

describe('portfolio-dashboard', () => {
  it('sums vault collateral from active loans', () => {
    const v = aggregateVaultCollateral([loan]);
    expect(v.floorAtomic).toBe('100000000');
    expect(v.riskAtomic).toBe('100000000');
    expect(v.marketCount).toBe(1);
  });

  it('aggregates outstanding debt', () => {
    const t = aggregateActiveLoans([loan]);
    expect(t.outstandingAtomic).toBe('101000000');
    expect(t.count).toBe(1);
  });

  it('combines wallet and vault position value', () => {
    const v = aggregateVaultCollateral([loan]);
    expect(totalPositionValueAtomic('50000000', '50000000', v)).toBe('300000000');
    expect(sumAtomic(['100000000', '200000000'])).toBe('300000000');
  });
});
