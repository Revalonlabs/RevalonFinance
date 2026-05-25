'use client';
/**
 * loan-settle-tracker — module-level registry of loans that the user has just
 * submitted a state-changing transaction for (repay, liquidation trigger,
 * etc). Hooks subscribe to this and aggressively poll while a loan is in
 * its "settling" window so the UI flips from active → closed within seconds
 * of the on-chain confirmation rather than waiting for the 45s background
 * refetch the unsettling steady-state uses.
 *
 * Why a module-level map instead of TanStack Query state:
 *   - The "did the user just press Repay?" signal needs to be readable from
 *     *every* query (useLoan, useLoans, useRepayPreview, usePortfolio) and
 *     must persist across modal unmount / page navigation. A query-key
 *     side channel would be invasive; a module-level Map is one import.
 *   - We use a simple subscriber pattern so React re-renders when the set
 *     changes (mark + clear). useSyncExternalStore is the cheapest way to
 *     subscribe a React component to non-React state in React 19.
 *
 * Entries auto-expire after `ttlMs` (default 60s) so a stuck reconciler
 * can't keep the UI in a permanent fast-poll state.
 */
import { useSyncExternalStore } from 'react';

interface Entry {
  expiresAt: number;
}

const settling = new Map<string, Entry>();
const listeners = new Set<() => void>();

function notify() {
  for (const l of listeners) l();
}

function normalise(loanId: string): string {
  return loanId.trim().toLowerCase();
}

/**
 * Mark a loan as "settling" for the next `ttlMs` milliseconds. Subscribers
 * (useLoan, useLoans, etc.) will switch to a 2-3s poll cadence for the
 * duration. Calling this is idempotent — repeated marks extend the TTL.
 */
export function markLoanSettling(loanId: string, ttlMs = 60_000): void {
  const id = normalise(loanId);
  if (!id) return;
  settling.set(id, { expiresAt: Date.now() + ttlMs });
  notify();
  // Schedule an auto-clear so the UI returns to slow-poll exactly when the
  // entry expires (not just on the next subscriber re-render).
  setTimeout(() => {
    const e = settling.get(id);
    if (e && e.expiresAt <= Date.now()) {
      settling.delete(id);
      notify();
    }
  }, ttlMs + 100);
}

/** Clear a loan from the settling set (e.g. once the API confirms `closed_repaid`). */
export function clearLoanSettling(loanId: string): void {
  const id = normalise(loanId);
  if (settling.delete(id)) notify();
}

/** Snapshot — true if a loan is currently within its settling window. */
export function isLoanSettling(loanId: string | undefined): boolean {
  if (!loanId) return false;
  const e = settling.get(normalise(loanId));
  if (!e) return false;
  if (e.expiresAt <= Date.now()) {
    settling.delete(normalise(loanId));
    return false;
  }
  return true;
}

/** Snapshot — true if ANY loan is currently settling. Drives portfolio + list polling. */
export function anyLoanSettling(): boolean {
  if (settling.size === 0) return false;
  for (const [id, e] of settling) {
    if (e.expiresAt > Date.now()) return true;
    settling.delete(id);
  }
  return false;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * React hook — true while `loanId` is in the settling window. Causes the
 * subscribing component to re-render when the loan's settling state flips,
 * which lets `useLoan(loanId)` pick up the faster `refetchInterval`.
 */
export function useIsLoanSettling(loanId: string | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isLoanSettling(loanId),
    // SSR snapshot — never settling during prerender.
    () => false,
  );
}

/** React hook — true if any loan is currently settling. Used by useLoans + usePortfolio. */
export function useAnyLoanSettling(): boolean {
  return useSyncExternalStore(subscribe, anyLoanSettling, () => false);
}
