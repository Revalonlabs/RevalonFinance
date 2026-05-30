import { prefersReducedMotion } from '@/lib/motion';

const STORAGE_PREFIX = 'revalon_first_loan_celebrated_';

function storageKey(wallet: string): string {
  return `${STORAGE_PREFIX}${wallet.toLowerCase()}`;
}

/** Whether to fire the one-time first-loan celebration for this wallet. */
export function shouldCelebrateFirstLoanOpen(wallet: string, hadPriorLoans: boolean): boolean {
  if (typeof window === 'undefined' || !wallet || hadPriorLoans || prefersReducedMotion()) {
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
