'use client';

import { useSyncExternalStore } from 'react';

/**
 * Returns `true` after the component has mounted on the client.
 *
 * Use this to gate UI that depends on browser-only / persisted state which
 * loads synchronously on the client but isn't available during SSR — most
 * commonly: Privy's `ready` / `authenticated`, wagmi's connector state, theme
 * preference, transaction store hydration, etc.
 *
 * Pattern:
 *   const mounted = useMounted();
 *   const isReady = mounted && privyReady;     // SSR + first paint: false
 *
 * Implementation note: implemented via `useSyncExternalStore` rather than
 * `useState + useEffect(() => setMounted(true))` because React 19's
 * `react-hooks/set-state-in-effect` rule discourages the latter. `uSES`
 * cleanly returns the SSR snapshot (`false`) during server / first client
 * render, then the client snapshot (`true`) on subsequent renders.
 *
 * Spec: §6 Architectural Hydration Strategy.
 */
const subscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export function useMounted(): boolean {
  return useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
}
