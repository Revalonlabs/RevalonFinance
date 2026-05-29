'use client';

/**
 * RealtimeProvider — pushes server events into the TanStack Query cache.
 *
 * Two transports run side-by-side:
 *   1. Native EventSource against `/api/v1/streams/loans?address=…&token=…`.
 *      Fastest path. ~50-100ms from on-chain confirmation → UI update.
 *   2. viem watchContractEvent — belt-and-suspenders. If the SSE drops a
 *      frame (slow client buffer, proxy reconnect), the chain watcher will
 *      catch the same event a few blocks later.
 *
 * After this provider is mounted, every hook in the app can drop its
 * refetchInterval and rely on push-driven cache updates.
 *
 * Spec reference: §4 RealtimeProvider.
 */

import { usePrivy } from '@privy-io/react-auth';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { usePublicClient } from 'wagmi';

import { announce } from '@/lib/a11y/announcer';
import { useWalletAddress } from '@/hooks/useWallet';

const LOAN_MANAGER_ADDRESS = (process.env.NEXT_PUBLIC_LOAN_MANAGER_ADDRESS ??
  '0xA65FB0a758251f0783180Aa374f0744Ccb92D1c9') as `0x${string}`;

const loanManagerEventsAbi = [
  {
    type: 'event',
    name: 'LoanRepaid',
    inputs: [
      { name: 'loanId', type: 'bytes32', indexed: true },
      { name: 'borrower', type: 'address', indexed: true },
      { name: 'totalRepaid', type: 'uint256' },
      { name: 'fee', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'LoanOpened',
    inputs: [
      { name: 'loanId', type: 'bytes32', indexed: true },
      { name: 'borrower', type: 'address', indexed: true },
      { name: 'quoteHash', type: 'bytes32', indexed: true },
      { name: 'principal', type: 'uint256' },
      { name: 'fee', type: 'uint256' },
      { name: 'debtAtMaturity', type: 'uint256' },
      { name: 'maturityTs', type: 'uint64' },
      { name: 'policyVersion', type: 'uint64' },
    ],
  },
] as const;

interface RealtimeState {
  /** True after the SSE "hello" frame is received. */
  connected: boolean;
  /** Number of times we've had to reconnect since mount — useful for an indicator. */
  reconnects: number;
  /** Last event timestamp (epoch ms) — UI shows "X seconds ago". */
  lastEventAt: number | null;
}

const RealtimeContext = createContext<RealtimeState>({
  connected: false,
  reconnects: 0,
  lastEventAt: null,
});

export function useRealtime(): RealtimeState {
  return useContext(RealtimeContext);
}

/**
 * Resolve the API base URL for SSE. Mirrors what `getClient()` uses for fetch:
 *   - Empty string → use Next.js's /api/v1/* proxy (configured in next.config.mjs)
 *   - Non-empty   → call the Go API directly (handy for dev environments
 *                   without the proxy hop).
 *
 * EventSource doesn't follow relative URLs the same way fetch does, so we
 * explicitly construct an absolute path.
 */
function streamUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_API_URL ?? '';
  if (!base || typeof window === 'undefined') {
    return path;
  }
  try {
    return new URL(path, base).toString();
  } catch {
    return path;
  }
}

interface Props {
  children: React.ReactNode;
  /**
   * Override for tests/storybook to skip the SSE wiring. Defaults to
   * `NEXT_PUBLIC_REALTIME_DISABLED === '1'`.
   */
  disabled?: boolean;
}

export function RealtimeProvider({ children, disabled }: Props) {
  const qc = useQueryClient();
  const { authenticated, getAccessToken } = usePrivy();
  const address = useWalletAddress();
  const publicClient = usePublicClient();

  const [state, setState] = useState<RealtimeState>({
    connected: false,
    reconnects: 0,
    lastEventAt: null,
  });

  const esRef = useRef<EventSource | null>(null);
  const backoffRef = useRef(1000);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isDisabled =
    disabled ??
    (process.env.NEXT_PUBLIC_REALTIME_DISABLED === '1' || typeof window === 'undefined');

  useEffect(() => {
    if (isDisabled || !authenticated || !address) return undefined;

    let cancelled = false;

    const connect = async () => {
      if (cancelled) return;
      // EventSource cannot set headers. Pass the Privy JWT via query param —
      // it's short-lived (Privy default is 15m) and the SSE server logs are
      // configured to redact `?token=` values.
      let token = '';
      try {
        token = (await getAccessToken()) ?? '';
      } catch {
        token = '';
      }
      if (cancelled) return;
      if (!token) {
        // No token yet (Privy still hydrating). Try again shortly.
        reconnectTimeoutRef.current = setTimeout(connect, 1000);
        return;
      }

      const url = streamUrl(
        `/api/v1/streams/loans?address=${encodeURIComponent(address)}&token=${encodeURIComponent(token)}`,
      );

      const es = new EventSource(url);
      esRef.current = es;

      es.addEventListener('hello', () => {
        backoffRef.current = 1000; // reset backoff on successful handshake
        setState((s) => ({ ...s, connected: true, lastEventAt: Date.now() }));
      });

      // ── Loan lifecycle events ──────────────────────────────────────
      es.addEventListener('loan.opened', (e) => {
        const payload = parseEvent<{ loanId: string; borrower: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        // The loan rows are owned by the server — invalidate so we pick up
        // the freshly indexed record + its collateral hash.
        qc.invalidateQueries({ queryKey: ['loans', payload.borrower] });
        qc.invalidateQueries({ queryKey: ['loans'] });
        qc.invalidateQueries({ queryKey: ['portfolio', payload.borrower] });
        announce('New loan opened on-chain.');
      });

      es.addEventListener('loan.repaid', (e) => {
        const payload = parseEvent<{ loanId: string; borrower: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        // Optimistic flip — the server will fully repopulate on the next fetch.
        qc.setQueryData(['loan', payload.loanId], (old: unknown) => {
          if (!old || typeof old !== 'object') return old;
          return {
            ...(old as Record<string, unknown>),
            state: 'closed_repaid',
            outstandingDebtAtomic: '0',
          };
        });
        qc.invalidateQueries({ queryKey: ['loan', payload.loanId] });
        qc.invalidateQueries({ queryKey: ['loans', payload.borrower] });
        qc.invalidateQueries({ queryKey: ['loans'] });
        qc.invalidateQueries({ queryKey: ['portfolio', payload.borrower] });
        qc.invalidateQueries({ queryKey: ['repay-preview', payload.loanId] });
        qc.invalidateQueries({ queryKey: ['pool-stats'] });
        announce('Loan repaid successfully.');
      });

      es.addEventListener('loan.overdue', (e) => {
        const payload = parseEvent<{ loanId: string; borrower: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        qc.invalidateQueries({ queryKey: ['loan', payload.loanId] });
        qc.invalidateQueries({ queryKey: ['loans'] });
        announce('A loan has become overdue. Grace period started.', 'assertive');
      });

      es.addEventListener('loan.liquidation_pending', (e) => {
        const payload = parseEvent<{ loanId: string; borrower: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        qc.invalidateQueries({ queryKey: ['loan', payload.loanId] });
        qc.invalidateQueries({ queryKey: ['loans'] });
        announce('Liquidation triggered for a loan.', 'assertive');
      });

      es.addEventListener('loan.closed_liquidated', (e) => {
        const payload = parseEvent<{ loanId: string; borrower: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        qc.invalidateQueries({ queryKey: ['loan', payload.loanId] });
        qc.invalidateQueries({ queryKey: ['loans'] });
        qc.invalidateQueries({ queryKey: ['portfolio', payload.borrower] });
        announce('Loan closed by liquidation.');
      });

      es.addEventListener('loan.closed_bad_debt', (e) => {
        const payload = parseEvent<{ loanId: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        qc.invalidateQueries({ queryKey: ['loan', payload.loanId] });
        qc.invalidateQueries({ queryKey: ['loans'] });
        qc.invalidateQueries({ queryKey: ['pool-stats'] });
        announce('Loan closed with bad debt absorbed by reserve.', 'assertive');
      });

      // ── Lender / pool events ──────────────────────────────────────
      es.addEventListener('lender.deposited', (e) => {
        const payload = parseEvent<{ lender: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        qc.invalidateQueries({ queryKey: ['lender-position', payload.lender] });
        qc.invalidateQueries({ queryKey: ['pool-stats'] });
      });

      es.addEventListener('lender.withdrew', (e) => {
        const payload = parseEvent<{ lender: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        qc.invalidateQueries({ queryKey: ['lender-position', payload.lender] });
        qc.invalidateQueries({ queryKey: ['pool-stats'] });
      });

      es.addEventListener('pool.updated', () => {
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        qc.invalidateQueries({ queryKey: ['pool-stats'] });
      });

      es.addEventListener('drift.alert', (e) => {
        const payload = parseEvent<{ loanId: string }>(e);
        setState((s) => ({ ...s, lastEventAt: Date.now() }));
        if (!payload) return;
        qc.invalidateQueries({ queryKey: ['loan-drift', payload.loanId] });
        qc.invalidateQueries({ queryKey: ['drift-active'] });
        announce('Drift alert raised on a loan.', 'assertive');
      });

      // ── Reconnect strategy ────────────────────────────────────────
      // EventSource auto-reconnects, BUT it does so with an internal
      // ~3s default that we can't tune. By replacing the EventSource on
      // error with exponential backoff, we keep clean reconnect telemetry
      // and avoid hammering the API while it's struggling.
      es.onerror = () => {
        if (cancelled) return;
        es.close();
        esRef.current = null;
        setState((s) => ({ ...s, connected: false }));
        const delay = Math.min(backoffRef.current * 2, 30_000);
        backoffRef.current = delay;
        reconnectTimeoutRef.current = setTimeout(() => {
          setState((s) => ({ ...s, reconnects: s.reconnects + 1 }));
          void connect();
        }, delay);
      };
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (esRef.current) {
        esRef.current.close();
        esRef.current = null;
      }
      setState({ connected: false, reconnects: 0, lastEventAt: null });
    };
  }, [authenticated, address, qc, getAccessToken, isDisabled]);

  // ── viem chain watcher — belt-and-suspenders (OFF by default) ─────
  // SSE is the primary realtime transport. This viem fallback polls the chain
  // RPC (eth_getLogs / eth_getFilterChanges) on an interval, which — now that
  // every chain call is proxied same-origin — shows up as a constant stream of
  // /api/v1/rpc requests even on pages with no loans (e.g. the faucet). That is
  // wasteful and burns Alchemy quota for an edge case SSE already covers, so it
  // is disabled unless explicitly opted in via NEXT_PUBLIC_CHAIN_EVENT_WATCHER=1.
  const chainWatcherEnabled = process.env.NEXT_PUBLIC_CHAIN_EVENT_WATCHER === '1';
  useEffect(() => {
    if (!chainWatcherEnabled || isDisabled || !address || !publicClient) return undefined;
    let unwatch: (() => void) | undefined;
    try {
      unwatch = publicClient.watchContractEvent({
        address: LOAN_MANAGER_ADDRESS,
        abi: loanManagerEventsAbi,
        eventName: 'LoanRepaid',
        args: { borrower: address as `0x${string}` },
        onLogs: () => {
          qc.invalidateQueries({ queryKey: ['loans', address] });
          qc.invalidateQueries({ queryKey: ['portfolio', address] });
        },
        // High poll-interval — SSE is primary, this is fallback only.
        pollingInterval: 12_000,
      });
    } catch {
      // Some RPC providers don't support filters on Amoy free tier — silent fail.
    }
    return () => {
      unwatch?.();
    };
  }, [chainWatcherEnabled, address, publicClient, qc, isDisabled]);

  return <RealtimeContext.Provider value={state}>{children}</RealtimeContext.Provider>;
}

function parseEvent<T>(e: MessageEvent): T | null {
  try {
    return JSON.parse(e.data) as T;
  } catch {
    return null;
  }
}
