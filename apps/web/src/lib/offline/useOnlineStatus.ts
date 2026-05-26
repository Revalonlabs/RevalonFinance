'use client';

import { useSyncExternalStore } from 'react';

/**
 * useOnlineStatus — reactive `navigator.onLine` with SSR-safe defaults.
 *
 * `useSyncExternalStore` is used instead of `useState + useEffect` because
 * it correctly snapshots the current value during render. With `useState`
 * the first render returns `true` (the default) even when offline.
 */

function subscribe(cb: () => void) {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

function getSnapshot(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine;
}

function getServerSnapshot(): boolean {
  // Optimistic: assume online during SSR so the OfflineBanner doesn't flash
  // on every refresh. The client snapshot will correct this within one tick.
  return true;
}

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
