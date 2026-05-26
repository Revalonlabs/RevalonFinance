import { describe, expect, it } from 'vitest';

import { Money } from '@/lib/models/money';

describe('Money', () => {
  describe('constructors', () => {
    it('parses atomic strings', () => {
      expect(Money.fromAtomic('1000000').format({ compact: true })).toBe('1');
      expect(Money.fromAtomic('85000000').format()).toBe('85.00');
    });

    it('parses human input', () => {
      expect(Money.fromHuman('12.34').toAtomic()).toBe('12340000');
      expect(Money.fromHuman('0.000001').toAtomic()).toBe('1');
    });

    it('returns zero for invalid input', () => {
      expect(Money.fromAtomic('').isZero()).toBe(true);
      expect(Money.fromAtomic('not a number').isZero()).toBe(true);
    });
  });

  describe('arithmetic', () => {
    it('adds and subtracts exactly', () => {
      const a = Money.fromHuman('1.5');
      const b = Money.fromHuman('0.5');
      expect(a.plus(b).format()).toBe('2.00');
      expect(a.minus(b).format()).toBe('1.00');
    });

    it('handles negative values', () => {
      const a = Money.fromHuman('1');
      const b = Money.fromHuman('5');
      const diff = a.minus(b);
      expect(diff.isNegative()).toBe(true);
      expect(diff.format()).toBe('-4.00');
      expect(diff.abs().format()).toBe('4.00');
    });

    it('multiplies by bps', () => {
      const a = Money.fromHuman('100');
      expect(a.timesBps(5000).format()).toBe('50.00'); // 50%
      expect(a.timesBps(150).format()).toBe('1.50'); // 1.5%
    });

    it('preserves precision below 6 decimals', () => {
      // 1.123456 + 0.000001 = 1.123457
      const a = Money.fromHuman('1.123456');
      const b = Money.fromHuman('0.000001');
      expect(a.plus(b).format({ decimals: 6, compact: false })).toBe('1.123457');
    });
  });

  describe('predicates', () => {
    it('compares values correctly', () => {
      const a = Money.fromHuman('10');
      const b = Money.fromHuman('20');
      expect(a.lt(b)).toBe(true);
      expect(b.gt(a)).toBe(true);
      expect(a.lte(a)).toBe(true);
      expect(a.gte(a)).toBe(true);
      expect(a.eq(Money.fromAtomic('10000000'))).toBe(true);
    });
  });

  describe('display', () => {
    it('formats with commas and decimals', () => {
      const m = Money.fromHuman('1234567.89');
      expect(m.format({ decimals: 2 })).toBe('1,234,567.89');
      expect(m.format({ decimals: 2, commas: false })).toBe('1234567.89');
    });

    it('strips trailing zeros when compact', () => {
      expect(Money.fromHuman('1.5').format({ decimals: 6, compact: true })).toBe('1.5');
      expect(Money.fromHuman('1').format({ decimals: 6, compact: true })).toBe('1');
    });

    it('formats USD with prefix', () => {
      expect(Money.fromHuman('42.5').formatUsd()).toBe('$42.50');
      expect(Money.fromHuman('-10').formatUsd()).toBe('-$10.00');
    });
  });
});
