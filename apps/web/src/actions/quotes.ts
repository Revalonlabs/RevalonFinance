'use server';

/**
 * Server Action — request a signed quote.
 *
 * The browser POSTs the validated form values to this action; the action
 * forwards the request server-to-server to the Go API with the user's Privy
 * token. Benefits:
 *   - JWT never leaks into the browser bundle / query params
 *   - validation runs server-side with the SAME zod schema as the form
 *   - the result is a typed `QuoteResponse` (no any, no JSON.parse)
 *
 * Spec reference: §8 Forms.
 */

import { createSafeActionClient } from 'next-safe-action';
import { headers as nextHeaders } from 'next/headers';
import { z } from 'zod';

import { BorrowFormSchema, type QuoteResponse } from '@revalon/types';

import { getServerSidePrivyToken } from '@/lib/auth/server';

const action = createSafeActionClient({
  handleServerError(e) {
    return e instanceof Error ? e.message : 'Action failed';
  },
});

const RequestQuoteInputSchema = BorrowFormSchema.extend({
  borrowerAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/u, 'Invalid borrower address'),
  snapshotId: z.string().min(1, 'snapshotId required'),
  settlementAsset: z.enum(['USDC', 'pUSD']).optional(),
});

function termDaysToMaturityTs(termDays: string): number {
  // termDays is already validated by BorrowTermSchema to be a positive
  // integer string within [BORROW_TERM_MIN_DAYS, BORROW_TERM_MAX_DAYS].
  const days = Number(termDays);
  return Math.floor(Date.now() / 1000) + days * 24 * 60 * 60;
}

function principalToAtomic(principal: string): string {
  // USDC = 6 decimals. Schema already validated the shape.
  const [whole, frac = ''] = principal.split('.');
  const fracPadded = (frac + '000000').slice(0, 6);
  const total = BigInt(whole) * 1_000_000n + BigInt(fracPadded || '0');
  return total.toString();
}

function apiBaseUrl(): string {
  // Server-side: prefer the env URL; otherwise use the Host header so we go
  // through Next's /api/v1/* proxy. Both are acceptable.
  const explicit = process.env.REVALON_INTERNAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? '';
  if (explicit) return explicit.replace(/\/$/, '');
  return '';
}

export const requestQuoteAction = action
  .schema(RequestQuoteInputSchema)
  .action(async ({ parsedInput }): Promise<QuoteResponse> => {
    const token = await getServerSidePrivyToken();
    if (!token) throw new Error('Sign in to request a quote.');

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    // Forward request id if the inbound request has one — keeps the API
    // observability story consistent across the action boundary.
    try {
      const h = await nextHeaders();
      const rid = h.get('x-request-id');
      if (rid) headers['X-Request-Id'] = rid;
    } catch {
      /* nextHeaders unavailable outside RSC — ignore */
    }

    const body = {
      borrowerAddress: parsedInput.borrowerAddress,
      snapshotId: parsedInput.snapshotId,
      principalAtomic: principalToAtomic(parsedInput.principal),
      maturityTs: termDaysToMaturityTs(parsedInput.termDays),
      ...(parsedInput.settlementAsset ? { settlementAsset: parsedInput.settlementAsset } : {}),
    };

    const base = apiBaseUrl();
    const url = `${base}/api/v1/quotes`;
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      // Server Actions should not be cached.
      cache: 'no-store',
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(text || `Quote request failed (${res.status})`);
    }
    return (await res.json()) as QuoteResponse;
  });
