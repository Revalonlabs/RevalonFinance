import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shouldCelebrateFirstLoanOpen } from '@/lib/first-loan-celebration';

describe('shouldCelebrateFirstLoanOpen', () => {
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

  it('returns true once per wallet when no prior loans', () => {
    expect(shouldCelebrateFirstLoanOpen(wallet, false)).toBe(true);
    expect(shouldCelebrateFirstLoanOpen(wallet, false)).toBe(false);
  });

  it('skips when user already had loans', () => {
    expect(shouldCelebrateFirstLoanOpen(wallet, true)).toBe(false);
    expect(localStorage.getItem('revalon_first_loan_celebrated_0xabc123')).toBeNull();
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
    expect(shouldCelebrateFirstLoanOpen(wallet, false)).toBe(false);
  });
});
