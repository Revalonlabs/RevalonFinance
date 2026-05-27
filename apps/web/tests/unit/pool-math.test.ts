import { describe, expect, it } from 'vitest';

import {
  parseExchangeRate6dp,
  withdrawUsdcOutAtomic,
  depositRlUsdcMintedAtomic,
} from '@revalon/types';

/**
 * Regression suite for the bigint exchange-rate math used in the lender
 * deposit/withdraw preview.
 *
 * Originally the preview did `Number(formatUSDC(...)) * Number(rate)`. That
 * produced `NaN` once the formatted amount crossed 1,000 (commas), so a user
 * trying to withdraw 5,010 rlUSDC saw "~0 USDC". This file pins the new
 * bigint implementation to the on-chain formulas:
 *
 *   withdraw: usdcOut = (rlUsdcAmount * rate) / RATE_PRECISION
 *   deposit:  rlUsdcMinted = (usdcAmount * RATE_PRECISION) / rate
 */
describe('parseExchangeRate6dp', () => {
  it('parses integers, decimals, and trailing zeros', () => {
    expect(parseExchangeRate6dp('1')).toBe(1_000_000n);
    expect(parseExchangeRate6dp('1.000119')).toBe(1_000_119n);
    expect(parseExchangeRate6dp('2.5')).toBe(2_500_000n);
    expect(parseExchangeRate6dp('1.000000')).toBe(1_000_000n);
  });

  it('defaults to 1.0 for empty / null / "0" inputs', () => {
    expect(parseExchangeRate6dp('')).toBe(1_000_000n);
    expect(parseExchangeRate6dp(undefined)).toBe(1_000_000n);
    expect(parseExchangeRate6dp(null)).toBe(1_000_000n);
    expect(parseExchangeRate6dp('0')).toBe(1_000_000n);
  });

  it('truncates extra precision past 6 decimals', () => {
    expect(parseExchangeRate6dp('1.0001199999')).toBe(1_000_119n);
  });

  it('throws on garbage input', () => {
    expect(() => parseExchangeRate6dp('abc')).toThrow();
    expect(() => parseExchangeRate6dp('1.2.3')).toThrow();
  });
});

describe('withdrawUsdcOutAtomic', () => {
  it('returns the deposit amount at rate 1.0', () => {
    expect(withdrawUsdcOutAtomic('10000000', '1.000000')).toBe('10000000');
  });

  it('regression: 5,010 rlUSDC at 1.000119 ≠ 0 (the original bug)', () => {
    // 5_010_000_000 atomic × 1_000_119 / 1_000_000 = 5_010_596_190
    const out = withdrawUsdcOutAtomic('5010000000', '1.000119');
    expect(out).toBe('5010596190');
  });

  it('matches the screenshots: 100 and 10 rlUSDC at 1.000119', () => {
    expect(withdrawUsdcOutAtomic('100000000', '1.000119')).toBe('100011900');
    expect(withdrawUsdcOutAtomic('10000000', '1.000119')).toBe('10001190');
  });

  it('handles a zero balance gracefully', () => {
    expect(withdrawUsdcOutAtomic('0', '1.000119')).toBe('0');
  });

  it('uses bigint precision for very large positions', () => {
    // 1,000,000 rlUSDC at rate 1.234567 → 1,234,567 USDC, no precision loss
    expect(withdrawUsdcOutAtomic('1000000000000', '1.234567')).toBe('1234567000000');
  });
});

describe('depositRlUsdcMintedAtomic', () => {
  it('mints 1:1 at rate 1.0', () => {
    expect(depositRlUsdcMintedAtomic('10000000', '1.000000')).toBe('10000000');
  });

  it('mints fewer rlUSDC as the rate appreciates', () => {
    // 10 USDC at rate 1.000119 → 10 * 1e6 / 1.000119 ≈ 9.998811 rlUSDC
    const out = depositRlUsdcMintedAtomic('10000000', '1.000119');
    expect(out).toBe('9998810');
  });

  it('rejects a zero rate (would divide by zero on-chain)', () => {
    expect(() => depositRlUsdcMintedAtomic('1000000', '0.000000')).toThrow();
  });
});

describe('roundtrip: deposit → withdraw at the same rate', () => {
  it('returns approximately the original USDC (1-unit rounding loss is fine)', () => {
    const rate = '1.000119';
    const usdcIn = '10000000'; // 10 USDC
    const rl = depositRlUsdcMintedAtomic(usdcIn, rate);
    const usdcOut = withdrawUsdcOutAtomic(rl, rate);
    // Floor-division on both sides can lose up to ~1 atomic unit (1e-6 USDC).
    const diff = BigInt(usdcIn) - BigInt(usdcOut);
    expect(diff >= 0n && diff <= 1n).toBe(true);
  });
});
