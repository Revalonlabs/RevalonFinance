import { prefersReducedMotion } from '@/lib/motion';

const STORAGE_PREFIX = 'revalon_first_deposit_celebrated_';

function storageKey(wallet: string): string {
  return `${STORAGE_PREFIX}${wallet.toLowerCase()}`;
}

/** Whether to fire the one-time first-deposit celebration for this wallet. */
export function shouldCelebrateFirstDeposit(wallet: string, hadPriorPosition: boolean): boolean {
  if (typeof window === 'undefined' || !wallet || hadPriorPosition || prefersReducedMotion()) {
    return false;
  }
  try {
    const key = storageKey(wallet);
    if (localStorage.getItem(key)) return false;
    localStorage.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}
