import { describe, expect, it } from 'vitest';
import { RevalonAPIError } from '@revalon/sdk';
import { toUserMessage } from '@/lib/api-errors';

// RevalonAPIError(status, code, message, body)
describe('toUserMessage', () => {
  it('maps known API error codes to friendly copy', () => {
    expect(toUserMessage(new RevalonAPIError(403, 'forbidden', 'nope', null))).toMatch(
      /not allowed/i,
    );
    expect(toUserMessage(new RevalonAPIError(429, 'rate_limited', 'slow down', null))).toMatch(
      /too many requests/i,
    );
    expect(toUserMessage(new RevalonAPIError(401, 'invalid_beta_token', 'x', null))).toMatch(
      /beta session expired/i,
    );
    expect(toUserMessage(new RevalonAPIError(403, 'borrower_not_allowlisted', 'x', null))).toMatch(
      /redeemed a beta invite/i,
    );
  });

  it('maps fetch/network failures to calm connectivity copy', () => {
    expect(toUserMessage(new Error('Failed to fetch'))).toMatch(/couldn.t reach|connection/i);
    expect(toUserMessage(new TypeError('Load failed'))).toMatch(/couldn.t reach|connection/i);
  });

  it('keeps curated copy for the internal code (never the raw blob)', () => {
    const blob =
      'Internal error\n    at Object.<anonymous> (/app/x.js:1:1) Request body: {"method":"eth_call"}';
    const out = toUserMessage(new RevalonAPIError(500, 'internal', blob, null));
    expect(out).toMatch(/something went wrong on the server/i);
    expect(out).not.toContain('eth_call');
  });

  it('replaces an over-long unknown-code message instead of dumping it', () => {
    const blob = 'y'.repeat(400);
    const out = toUserMessage(new RevalonAPIError(400, 'weird_code', blob, null));
    expect(out).not.toContain(blob);
    expect(out).toMatch(/request failed/i);
  });

  it('passes through short non-API error messages', () => {
    expect(toUserMessage(new Error('Enter your invite code.'))).toBe('Enter your invite code.');
  });
});
