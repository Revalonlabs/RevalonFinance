'use client';

import { useEffect, useMemo, useState } from 'react';
import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { WagmiProvider } from '@privy-io/wagmi';
import { QueryClient, HydrationBoundary, type DehydratedState } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { wagmiConfig } from '@/lib/wagmi';
import { DEFAULT_CHAIN_ID, PRIVY_APP_ID } from '@/lib/chains';
import { getClient } from '@/lib/api';
import { polygon, polygonAmoy } from 'wagmi/chains';
import { PrivyWalletAligner } from '@/components/PrivyWalletAligner';
import { PortfolioBootSeed } from '@/components/PortfolioBootSeed';
import { createNoopStorage } from '@/lib/noop-storage';
import { Toaster } from 'sonner';
import { RealtimeProvider } from '@/lib/realtime/RealtimeProvider';
import { TxDrawer } from '@/components/tx/TxDrawer';
import { OfflineBanner } from '@/components/layout/OfflineBanner';
import { reportWebVitals } from '@/lib/instrumentation';
import { useTxStore } from '@/lib/tx/store';
import { registerServiceWorker } from '@/lib/offline/registerSW';

function ApiBootstrap({ children }: { children: React.ReactNode }) {
  const { getAccessToken, authenticated } = usePrivy();
  // Must run during render, not in useEffect: React runs child effects (e.g. TanStack
  // Query fetching /me/profile) before parent effects, so a deferred registration
  // leaves the first requests without Authorization → 401.
  getClient(async () => (authenticated ? ((await getAccessToken()) ?? undefined) : undefined));
  return <>{children}</>;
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
            // After RealtimeProvider lands, our updates arrive via SSE so we
            // can afford a much longer stale time. Specific queries that
            // need stronger freshness opt in via per-query staleTime.
            staleTime: 60_000,
            gcTime: 1000 * 60 * 45,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  // Web-vitals → Sentry + SW registration. One-time wiring per session.
  useEffect(() => {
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

  const persister = useMemo(
    () =>
      createSyncStoragePersister({
        storage: typeof window !== 'undefined' ? window.localStorage : createNoopStorage(),
        key: 'revalon_rq_cache_v1',
      }),
    [],
  );

  const defaultChain = DEFAULT_CHAIN_ID === 137 ? polygon : polygonAmoy;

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
        },
        loginMethods: ['email', 'wallet', 'google'],
        defaultChain,
        supportedChains: [polygonAmoy, polygon],
      }}
    >
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: 1000 * 60 * 60 * 12,
          dehydrateOptions: {
            shouldDehydrateQuery: (query) => {
              const head = query.queryKey[0];
              return head === 'portfolio' || head === 'pool-stats';
            },
          },
        }}
      >
        <WagmiProvider config={wagmiConfig}>
          <PortfolioBootSeed />
          <PrivyWalletAligner />
          <RealtimeProvider>
            <HydrationBoundary state={dehydratedState}>
              <ApiBootstrap>{children}</ApiBootstrap>
            </HydrationBoundary>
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
