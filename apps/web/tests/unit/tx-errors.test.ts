import { describe, expect, it } from 'vitest';
import { formatTransactionError } from '@/lib/tx-errors';

describe('formatTransactionError', () => {
  it('explains Polygon-style minimum tip rejection', () => {
    const msg =
      'transaction gas price below minimum: gas tip cap 24250000000, minimum needed 25000000000';
    const out = formatTransactionError(new Error(msg));
    expect(out).toMatch(/fee too low/i);
    expect(out).toMatch(/24\.\d gwei/);
    expect(out).toMatch(/25 gwei/);
  });

  it('maps user rejection', () => {
    expect(formatTransactionError(new Error('User rejected the request.'))).toMatch(/cancelled/i);
  });
});
