/** Seconds after openLoan submission before we show a "check Polygonscan" warning. */
export const OPEN_LOAN_CONFIRM_TIMEOUT_SEC = 600;

export type PendingOpenStatus = 'confirming' | 'stale';

export function pendingOpenStatus(
  submittedAtUnix: number,
  nowSec = Math.floor(Date.now() / 1000),
): PendingOpenStatus {
  if (submittedAtUnix <= 0) return 'confirming';
  return nowSec - submittedAtUnix >= OPEN_LOAN_CONFIRM_TIMEOUT_SEC ? 'stale' : 'confirming';
}
