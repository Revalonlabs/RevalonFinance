/** Session flag: user finished faucet onboarding (stablecoins + ≥1 mint) this session. */
export const FAUCET_JOURNEY_KEY = 'revalon:faucet-journey-complete';

export function markFaucetJourneyComplete(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.setItem(FAUCET_JOURNEY_KEY, String(Date.now()));
  } catch {
    /* quota / private mode */
  }
}

export function isFaucetJourneyPending(): boolean {
  if (typeof sessionStorage === 'undefined') return false;
  try {
    return sessionStorage.getItem(FAUCET_JOURNEY_KEY) != null;
  } catch {
    return false;
  }
}

export function clearFaucetJourneyPending(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(FAUCET_JOURNEY_KEY);
  } catch {
    /* ignore */
  }
}

/** Default auto-redirect after faucet onboarding completes. */
export const FAUCET_BORROW_HREF = '/borrow?from=faucet';
