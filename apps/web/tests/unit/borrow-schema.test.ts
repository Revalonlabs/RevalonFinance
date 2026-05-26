import { describe, expect, it } from 'vitest';

import { BorrowFormSchema, DepositFormSchema, WithdrawFormSchema } from '@revalon/types';

describe('BorrowFormSchema', () => {
  it('accepts a valid principal + term', () => {
    const parsed = BorrowFormSchema.safeParse({ principal: '100', termDays: '30' });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.principal).toBe('100');
      expect(parsed.data.termDays).toBe('30');
    }
  });

  it('accepts a principal with up to 6 decimals (above the 1 USDC floor)', () => {
    expect(BorrowFormSchema.safeParse({ principal: '1.123456', termDays: '7' }).success).toBe(true);
  });

  it('rejects principal with > 6 decimals', () => {
    const parsed = BorrowFormSchema.safeParse({ principal: '1.1234567', termDays: '7' });
    expect(parsed.success).toBe(false);
  });

  it('rejects principal below the 1 USDC minimum', () => {
    const parsed = BorrowFormSchema.safeParse({ principal: '0.5', termDays: '7' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0].message).toMatch(/Minimum/i);
    }
  });

  it('rejects principal above the 500 USDC beta cap', () => {
    const parsed = BorrowFormSchema.safeParse({ principal: '501', termDays: '30' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0].message).toMatch(/Maximum/i);
    }
  });

  it('rejects empty principal', () => {
    expect(BorrowFormSchema.safeParse({ principal: '', termDays: '30' }).success).toBe(false);
  });

  it('rejects unknown term', () => {
    // @ts-expect-error - testing runtime validation
    expect(BorrowFormSchema.safeParse({ principal: '100', termDays: '90' }).success).toBe(false);
  });
});

describe('DepositFormSchema', () => {
  it('accepts a valid USDC amount', () => {
    expect(DepositFormSchema.safeParse({ amount: '100.50' }).success).toBe(true);
  });
  it('rejects empty amount', () => {
    expect(DepositFormSchema.safeParse({ amount: '' }).success).toBe(false);
  });
  it('rejects non-numeric input', () => {
    expect(DepositFormSchema.safeParse({ amount: 'one hundred' }).success).toBe(false);
  });
});

describe('WithdrawFormSchema', () => {
  it('accepts up to 18 decimals for rlUSDC', () => {
    expect(
      WithdrawFormSchema.safeParse({ rlUsdcAmount: '1.123456789012345678' }).success,
    ).toBe(true);
  });
  it('rejects too many decimals', () => {
    expect(
      WithdrawFormSchema.safeParse({ rlUsdcAmount: '1.1234567890123456789' }).success,
    ).toBe(false);
  });
});
