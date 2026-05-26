import { describe, expect, it } from 'vitest';

import type { Loan } from '@revalon/types';

import { LoanModel } from '@/lib/models/loan';
import { Money } from '@/lib/models/money';

function makeLoan(partial: Partial<Loan> = {}): Loan {
  return {
    loanId: '0xloan',
    borrowerAddress: '0xb0rr0wer',
    state: 'active',
    principalAtomic: '100000000', // 100 USDC
    feeAtomic: '1000000', // 1 USDC fee
    outstandingDebtAtomic: '101000000', // 101 USDC
    debtAtMaturityAtomic: '101000000',
    settlementAsset: 'USDC',
    openedAt: 1700000000,
    maturityTs: 1800000000, // far future
    healthFactor: '1.45',
    collateral: [],
    collateralHash: '0x0',
    policyVersion: 1,
    ...partial,
  };
}

describe('LoanModel', () => {
  it('exposes typed money values', () => {
    const l = new LoanModel(makeLoan());
    expect(l.principal.format()).toBe('100.00');
    expect(l.outstandingDebt.format()).toBe('101.00');
  });

  describe('state predicates', () => {
    it('distinguishes active / overdue / closed', () => {
      expect(new LoanModel(makeLoan({ state: 'active' })).isActive).toBe(true);
      expect(new LoanModel(makeLoan({ state: 'overdue' })).isOverdue).toBe(true);
      expect(new LoanModel(makeLoan({ state: 'closed_repaid' })).isRepaid).toBe(true);
      expect(new LoanModel(makeLoan({ state: 'closed_liquidated' })).isLiquidated).toBe(true);
      expect(new LoanModel(makeLoan({ state: 'closed_bad_debt' })).isBadDebt).toBe(true);
      expect(new LoanModel(makeLoan({ state: 'liquidation_pending' })).isLiquidating).toBe(true);
    });

    it('routes active+overdue as repayable', () => {
      expect(new LoanModel(makeLoan({ state: 'active' })).isRepayable).toBe(true);
      expect(new LoanModel(makeLoan({ state: 'overdue' })).isRepayable).toBe(true);
      expect(new LoanModel(makeLoan({ state: 'closed_repaid' })).isRepayable).toBe(false);
      expect(new LoanModel(makeLoan({ state: 'liquidation_pending' })).isRepayable).toBe(false);
    });
  });

  describe('health status', () => {
    it('maps HF to safe / warning / danger', () => {
      expect(new LoanModel(makeLoan({ healthFactor: '1.5' })).healthStatus).toBe('safe');
      expect(new LoanModel(makeLoan({ healthFactor: '1.2' })).healthStatus).toBe('warning');
      expect(new LoanModel(makeLoan({ healthFactor: '0.9' })).healthStatus).toBe('danger');
      expect(
        new LoanModel(makeLoan({ state: 'closed_repaid', healthFactor: '0' })).healthStatus,
      ).toBe('closed');
    });

    it('flags at-risk when HF below 1.1', () => {
      expect(new LoanModel(makeLoan({ healthFactor: '1.05' })).isAtRisk).toBe(true);
      expect(new LoanModel(makeLoan({ healthFactor: '1.5' })).isAtRisk).toBe(false);
    });
  });

  describe('canRepay', () => {
    it('rejects closed loans regardless of balance', () => {
      const l = new LoanModel(makeLoan({ state: 'closed_repaid' }));
      const r = l.canRepay(Money.fromHuman('1000'));
      expect(r.ok).toBe(false);
      expect(r.reason).toContain('Repaid');
    });

    it('rejects insufficient balance', () => {
      const l = new LoanModel(makeLoan({ state: 'active' }));
      const r = l.canRepay(Money.fromHuman('50'));
      expect(r.ok).toBe(false);
      expect(r.reason).toContain('Need');
      expect(r.reason).toContain('101');
    });

    it('accepts when balance ≥ debt and loan repayable', () => {
      const l = new LoanModel(makeLoan({ state: 'active' }));
      const r = l.canRepay(Money.fromHuman('200'));
      expect(r.ok).toBe(true);
    });
  });

  it('exposes status labels', () => {
    expect(new LoanModel(makeLoan({ state: 'closed_bad_debt' })).statusLabel).toBe('Bad debt');
    expect(new LoanModel(makeLoan({ state: 'overdue' })).statusLabel).toBe('Overdue');
    expect(new LoanModel(makeLoan({ state: 'liquidation_pending' })).statusLabel).toBe(
      'Liquidating',
    );
  });
});
