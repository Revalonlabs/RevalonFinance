import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { track } from '@/lib/analytics';

declare global {
  var dataLayer: Array<Record<string, unknown>> | undefined;
}

describe('analytics — dataLayer + gtag plumbing', () => {
  beforeEach(() => {
    // Clean window.dataLayer before each test so assertions are accurate.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).dataLayer = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).gtag = vi.fn();
  });

  afterEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (window as any).gtag;
  });

  it('faucet funnel events push to dataLayer with the right shape', () => {
    track.faucetViewed({ wallet_prefix: '0x1234abcd' });
    track.faucetClaimRequested({ wallet_prefix: '0x1234abcd' });
    track.faucetClaimSucceeded({
      wallet_prefix: '0x1234abcd',
      positions_count: 3,
      tx_count: 4,
    });
    track.faucetClaimFailed({ wallet_prefix: '0x1234abcd', message: 'cooldown' });
    track.faucetCtfMinted({ condition_id_prefix: '0xabcdef01', tx_hash: '0xdead' });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dl = (window as any).dataLayer as Array<Record<string, unknown>>;
    const events = dl.map((e) => e.event);
    expect(events).toEqual([
      'faucet_viewed',
      'faucet_claim_requested',
      'faucet_claim_succeeded',
      'faucet_claim_failed',
      'faucet_ctf_minted',
    ]);

    const succeeded = dl.find((e) => e.event === 'faucet_claim_succeeded');
    expect(succeeded?.positions_count).toBe(3);
    expect(succeeded?.tx_count).toBe(4);
  });

  it('forwards events to gtag when present', () => {
    track.faucetViewed({ wallet_prefix: '0xabc' });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((window as any).gtag).toHaveBeenCalledWith('event', 'faucet_viewed', {
      wallet_prefix: '0xabc',
    });
  });

  it('marketAllowlisted fires the right event name (admin telemetry)', () => {
    track.marketAllowlisted({
      source: 'polymarket',
      condition_id_prefix: '0xdeadbeef',
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dl = (window as any).dataLayer as Array<Record<string, unknown>>;
    expect(dl.at(-1)?.event).toBe('market_allowlisted');
    expect(dl.at(-1)?.source).toBe('polymarket');
  });
});
