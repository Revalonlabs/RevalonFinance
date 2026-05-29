/**
 * Human-readable errors for RelayLoanManager.openLoan — decodes custom
 * Solidity reverts and maps quote-timing failures to actionable copy.
 */
import { BaseError, decodeErrorResult } from 'viem';
import type { QuoteResponse } from '@revalon/types';

import { rawErrorMessage } from '@/lib/errors';
import { formatTransactionError } from '@/lib/tx-errors';

/** Seconds of quote TTL we treat as "too close to expiry" before submitting. */
export const QUOTE_OPEN_BUFFER_SEC = 20;

const loanManagerErrorsAbi = [
  { type: 'error', name: 'QuoteExpired', inputs: [] },
  { type: 'error', name: 'QuoteAlreadyUsed', inputs: [] },
  { type: 'error', name: 'NonceAlreadyUsed', inputs: [] },
  { type: 'error', name: 'BadSignature', inputs: [] },
  { type: 'error', name: 'WrongBorrower', inputs: [] },
  { type: 'error', name: 'CollateralMismatch', inputs: [] },
  { type: 'error', name: 'WrongMode', inputs: [] },
  { type: 'error', name: 'CapExceeded', inputs: [] },
  { type: 'error', name: 'PolicyVersionMismatch', inputs: [] },
  { type: 'error', name: 'PrincipalOutOfRange', inputs: [] },
  { type: 'error', name: 'TermOutOfRange', inputs: [] },
] as const;

const REVERT_MESSAGES: Record<string, string> = {
  QuoteExpired:
    'This quote expired while you were confirming in your wallet. Tap "New quote", then confirm both steps quickly — the vault approval can take a minute on mobile.',
  QuoteAlreadyUsed: 'This quote was already used. Tap "New quote" to get a fresh one.',
  NonceAlreadyUsed: 'This quote was already submitted. Check Your loans — it may already be open.',
  BadSignature:
    'The quote signature could not be verified on-chain. Tap "New quote" and try again.',
  WrongBorrower:
    'The wallet that signed this transaction is not allowed to borrow (wrong wallet, or not on the beta allowlist yet). Use your Privy embedded wallet, redeem your invite if you have not, wait a minute, then tap "New quote" and try again.',
  CollateralMismatch:
    'Your positions changed since this quote was created. Refresh portfolio, tap "New quote", and try again.',
  WrongMode: 'Borrowing is temporarily paused. Try again later.',
  CapExceeded: 'This borrow would exceed protocol limits. Try a smaller amount.',
  PolicyVersionMismatch:
    'Protocol settings changed since this quote. Refresh portfolio, tap "New quote", and try again.',
  PrincipalOutOfRange:
    'The borrow amount is outside allowed limits. Adjust the amount and get a new quote.',
  TermOutOfRange:
    'The loan term is outside allowed limits. Pick a different repay date and get a new quote.',
};

/** Client-side guard before we ask the wallet to sign openLoan. */
export function assertQuoteValidForOpen(
  quote: QuoteResponse,
  nowSec = Math.floor(Date.now() / 1000),
) {
  if (quote.expiresAt <= nowSec + QUOTE_OPEN_BUFFER_SEC) {
    throw new Error(REVERT_MESSAGES.QuoteExpired);
  }
}

export function formatOpenLoanError(err: unknown): string {
  const revertName = extractLoanManagerRevertName(err);
  if (revertName && REVERT_MESSAGES[revertName]) {
    return REVERT_MESSAGES[revertName];
  }

  const raw = rawErrorMessage(err);
  if (raw.includes('This quote expired')) return raw;

  return formatTransactionError(err);
}

function extractLoanManagerRevertName(err: unknown): string | undefined {
  if (err instanceof BaseError) {
    const withData = err.walk((e) => typeof (e as { data?: string }).data === 'string');
    const data = (withData as { data?: `0x${string}` })?.data;
    if (data) {
      try {
        return decodeErrorResult({ abi: loanManagerErrorsAbi, data }).errorName;
      } catch {
        /* fall through */
      }
    }
    const msg = `${err.shortMessage ?? ''} ${err.message ?? ''}`;
    return matchKnownRevertName(msg);
  }
  return matchKnownRevertName(rawErrorMessage(err));
}

function matchKnownRevertName(text: string): string | undefined {
  for (const name of Object.keys(REVERT_MESSAGES)) {
    if (text.includes(name)) return name;
  }
  return undefined;
}
