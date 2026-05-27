import { describe, expect, it } from 'vitest';

import { Money } from '@/lib/models/money';

describe('AnimatedNumber atomic scaling', () => {
  it('Money.toNumber divides 6-decimal atomic units', () => {
    expect(Money.fromAtomic('5000000000').toNumber()).toBe(5000);
    expect(Money.fromAtomic('101000000').toNumber()).toBe(101);
    expect(Money.fromAtomic('599993').toNumber()).toBeCloseTo(0.599993, 6);
  });
});
