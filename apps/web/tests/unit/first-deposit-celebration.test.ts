import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shouldCelebrateFirstDeposit } from '@/lib/first-deposit-celebration';

describe('shouldCelebrateFirstDeposit', () => {
  const wallet = '0xAbC123';

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'matchMedia',
      vi
        .fn()
        .mockReturnValue({
          matches: false,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns true once per wallet when no prior position', () => {
    expect(shouldCelebrateFirstDeposit(wallet, false)).toBe(true);
    expect(shouldCelebrateFirstDeposit(wallet, false)).toBe(false);
  });

  it('skips when user already had a lender position', () => {
    expect(shouldCelebrateFirstDeposit(wallet, true)).toBe(false);
    expect(localStorage.getItem('revalon_first_deposit_celebrated_0xabc123')).toBeNull();
  });

  it('respects prefers-reduced-motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi
        .fn()
        .mockReturnValue({
          matches: true,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }),
    );
    expect(shouldCelebrateFirstDeposit(wallet, false)).toBe(false);
  });
});
