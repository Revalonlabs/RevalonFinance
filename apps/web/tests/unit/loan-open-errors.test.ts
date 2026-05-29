import { describe, expect, it } from 'vitest';

import {
  assertQuoteValidForOpen,
  formatOpenLoanError,
  QUOTE_OPEN_BUFFER_SEC,
} from '@/lib/loan-open-errors';
import type { QuoteResponse } from '@revalon/types';

function quote(overrides: Partial<QuoteResponse> = {}): QuoteResponse {
  return {
    quoteId: 'q1',
    borrower: '0x000000000000000000000000000000000000abcd',
    principalAtomic: '100000000',
    feeAtomic: '1500000',
    debtAtMaturityAtomic: '101500000',
    collateralHash: '0x' + 'aa'.repeat(32),
    policyVersion: 1,
    nonce: '0x' + 'bb'.repeat(32),
    maturityTs: 1_900_000_000,
    expiresAt: 1_900_000_300,
    settlementAsset: '0x0000000000000000000000000000000000000001',
    digestHex: '0x' + 'cc'.repeat(32),
    signatureHex: '0x' + 'dd'.repeat(65),
    bundle: [{ tokenId: '1', amount: '100000000' }],
    state: 'pending',
    borrowBaseAtomic: '200000000',
    effectiveLtvBps: 8500,
    ltvPerCondition: [],
    ...overrides,
  };
}

describe('assertQuoteValidForOpen', () => {
  it('allows a quote with plenty of TTL remaining', () => {
    const now = 1_900_000_000;
    expect(() =>
      assertQuoteValidForOpen(quote({ expiresAt: now + QUOTE_OPEN_BUFFER_SEC + 60 }), now),
    ).not.toThrow();
  });

  it('rejects an expired quote', () => {
    const now = 1_900_000_400;
    expect(() => assertQuoteValidForOpen(quote({ expiresAt: now - 1 }), now)).toThrow(/expired/i);
  });
});

describe('formatOpenLoanError', () => {
  it('maps QuoteExpired revert text', () => {
    const out = formatOpenLoanError(
      new Error(
        'The contract function "openLoan" reverted with the following reason:\nQuoteExpired()',
      ),
    );
    expect(out).toMatch(/expired/i);
    expect(out).toMatch(/New quote/i);
  });

  it('maps WrongBorrower revert text', () => {
    const out = formatOpenLoanError(new Error('execution reverted: WrongBorrower()'));
    expect(out).toMatch(/wallet/i);
  });

  it('maps on-chain receipt failure', () => {
    const out = formatOpenLoanError(new Error('Transaction reverted on chain (0xabc123)'));
    expect(out).toMatch(/contract rejected|expired/i);
  });
});
