'use client';

import { useEffect, useMemo, useState } from 'react';
import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { WagmiProvider } from '@privy-io/wagmi';
import { QueryClient, HydrationBoundary, type DehydratedState } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createIdbPersister } from '@/lib/persist/idb-persister';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { wagmiConfig } from '@/lib/wagmi';
import { DEFAULT_CHAIN_ID, PRIVY_APP_ID, polygon, polygonAmoy } from '@/lib/chains';
import { getClient } from '@/lib/api';
import { PrivyWalletAligner } from '@/components/PrivyWalletAligner';
import { WrongNetworkBanner } from '@/components/WrongNetworkBanner';
import { PortfolioBootSeed } from '@/components/PortfolioBootSeed';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { RealtimeProvider } from '@/lib/realtime/RealtimeProvider';
import { TxDrawer } from '@/components/tx/TxDrawer';
import { OfflineBanner } from '@/components/layout/OfflineBanner';
import { reportWebVitals } from '@/lib/instrumentation';
import { useTxStore } from '@/lib/tx/store';
import { registerServiceWorker } from '@/lib/offline/registerSW';
import { useWalletAddress } from '@/hooks/useWallet';
import { track } from '@/lib/analytics';
import { initPosthog } from '@/lib/analytics/posthog';

function ApiBootstrap({ children }: { children: React.ReactNode }) {
  const { getAccessToken, authenticated } = usePrivy();
  // Must run during render, not in useEffect: React runs child effects (e.g. TanStack
  // Query fetching /me/profile) before parent effects, so a deferred registration
  // leaves the first requests without Authorization → 401.
  getClient(async () => (authenticated ? ((await getAccessToken()) ?? undefined) : undefined));
  return <>{children}</>;
}

function AnalyticsIdentityBridge() {
  const wallet = useWalletAddress();

  useEffect(() => {
    if (!wallet) {
      track.walletDisconnected();
      return;
    }
    track.walletConnected('privy_wallet');
    track.identifyWallet(wallet);
  }, [wallet]);

  return null;
}

export function Providers({
  children,
  dehydratedState,
}: {
  children: React.ReactNode;
  /**
   * RSC-prefetched query cache. Routes that call `prefetchPortfolio` /
   * `prefetchLoans` / `prefetchEarn` will pass their dehydrated state in
   * via a per-route wrapper; the top-level providers also accept one for
   * the root layout if needed.
   */
  dehydratedState?: DehydratedState;
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            /*
             * Real-time freshness is driven by `RealtimeProvider` (SSE + viem
             * contract watches), so on a route revisit we should render the
             * cached snapshot immediately and *not* fire a background refetch
             * that flickers the UI.
             *
             * `refetchOnMount: false` is the key knob for sub-100ms warm
             * navigation: the cached query result is treated as authoritative
             * until SSE pushes an update or the staleTime expires.
             *
             * Per-hook overrides can opt back in (e.g. settling phases), but
             * the *default* is "trust the cache, let SSE invalidate".
             */
            staleTime: 5 * 60_000,
            gcTime: 60 * 60_000,
            retry: 1,
            refetchOnMount: false,
            refetchOnWindowFocus: false,
            refetchOnReconnect: 'always',
          },
        },
      }),
  );

  // Web-vitals → Sentry + SW registration. One-time wiring per session.
  useEffect(() => {
    initPosthog();
    reportWebVitals();
    registerServiceWorker();
  }, []);

  // Periodic TxStore housekeeping — drops dismissed/very-old entries so
  // IndexedDB doesn't accrete forever.
  useEffect(() => {
    const id = setInterval(
      () => {
        try {
          useTxStore.getState().clearDismissed();
        } catch {
          /* ignore */
        }
      },
      5 * 60 * 1000,
    );
    return () => clearInterval(id);
  }, []);

  const persister = useMemo(() => createIdbPersister(), []);

  const isMainnet = DEFAULT_CHAIN_ID === 137;
  const defaultChain = isMainnet ? polygon : polygonAmoy;
  /** Testnet beta: Amoy only — avoids users lingering on Polygon mainnet after connect. */
  const supportedChains = isMainnet ? [polygon, polygonAmoy] : [polygonAmoy];

  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        appearance: {
          theme: 'light',
          accentColor: '#9021f5',
          /** Social / email first — avoids injected MetaMask dominating the modal in normal Chrome. */
          showWalletLoginFirst: false,
          logo: undefined,
        },
        embeddedWallets: {
          ethereum: { createOnLogin: 'users-without-wallets' },
          /** Headless signing — useTxFlow passes sponsor:true; no per-tx approval modal. */
          showWalletUIs: false,
        },
        loginMethods: ['email', 'google', 'wallet'],
        defaultChain,
        supportedChains,
      }}
    >
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: 1000 * 60 * 60 * 12,
          dehydrateOptions: {
            /*
             * Persist the read-mostly query results that are safe to show
             * stale-then-refresh on a hard reload. Mutations / pending tx
             * state lives in the Zustand TxStore, not here.
             */
            shouldDehydrateQuery: (query) => {
              const head = query.queryKey[0];
              return (
                head === 'portfolio' ||
                head === 'pool-stats' ||
                head === 'loans' ||
                head === 'loan' ||
                head === 'lender-position' ||
                head === 'apy-history' ||
                head === 'user-profile' ||
                head === 'faucet'
              );
            },
          },
        }}
      >
        <WagmiProvider config={wagmiConfig}>
          <AnalyticsIdentityBridge />
          <PortfolioBootSeed />
          <PrivyWalletAligner />
          <WrongNetworkBanner />
          <RealtimeProvider>
            {/* App-wide tooltip context so InfoTip works on any page without
                each route re-declaring its own provider (prevents the analytics
                "Tooltip must be used within TooltipProvider" crash). */}
            <TooltipProvider delayDuration={200}>
              <HydrationBoundary state={dehydratedState}>
                <ApiBootstrap>{children}</ApiBootstrap>
              </HydrationBoundary>
            </TooltipProvider>
            <TxDrawer />
            <OfflineBanner />
            <Toaster richColors closeButton position="top-center" />
          </RealtimeProvider>
        </WagmiProvider>
        {process.env.NODE_ENV === 'development' && <ReactQueryDevtools initialIsOpen={false} />}
      </PersistQueryClientProvider>
    </PrivyProvider>
  );
}
