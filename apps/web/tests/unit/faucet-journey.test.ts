import { afterEach, describe, expect, it } from 'vitest';

import {
  clearFaucetJourneyPending,
  FAUCET_BORROW_HREF,
  FAUCET_JOURNEY_KEY,
  isFaucetJourneyPending,
  markFaucetJourneyComplete,
} from '@/lib/faucet-journey';

describe('faucet-journey', () => {
  afterEach(() => {
    clearFaucetJourneyPending();
  });

  it('uses borrow href with from=faucet query', () => {
    expect(FAUCET_BORROW_HREF).toBe('/borrow?from=faucet');
  });

  it('tracks pending journey in sessionStorage', () => {
    expect(isFaucetJourneyPending()).toBe(false);
    markFaucetJourneyComplete();
    expect(isFaucetJourneyPending()).toBe(true);
    expect(sessionStorage.getItem(FAUCET_JOURNEY_KEY)).toBeTruthy();
    clearFaucetJourneyPending();
    expect(isFaucetJourneyPending()).toBe(false);
  });
});
