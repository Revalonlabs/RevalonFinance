import { describe, expect, it } from 'vitest';
import { OPEN_LOAN_CONFIRM_TIMEOUT_SEC, pendingOpenStatus } from '@/lib/loan-pending';

describe('pendingOpenStatus', () => {
  it('is confirming within timeout window', () => {
    const now = 1_000_000;
    expect(pendingOpenStatus(now - 60, now)).toBe('confirming');
  });

  it('is stale after 10 minutes', () => {
    const now = 1_000_000;
    expect(pendingOpenStatus(now - OPEN_LOAN_CONFIRM_TIMEOUT_SEC - 1, now)).toBe('stale');
  });
});
