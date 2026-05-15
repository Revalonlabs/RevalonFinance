'use client';

import { useMemo, useState } from 'react';
import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { WagmiProvider } from '@privy-io/wagmi';
import { QueryClient } from '@tanstack/react-query';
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

function ApiBootstrap({ children }: { children: React.ReactNode }) {
  const { getAccessToken, authenticated } = usePrivy();
  // Must run during render, not in useEffect: React runs child effects (e.g. TanStack
  // Query fetching /me/profile) before parent effects, so a deferred registration
  // leaves the first requests without Authorization → 401.
  getClient(async () => (authenticated ? ((await getAccessToken()) ?? undefined) : undefined));
  return <>{children}</>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            gcTime: 1000 * 60 * 45,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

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
          <ApiBootstrap>{children}</ApiBootstrap>
          <Toaster richColors closeButton position="top-center" />
        </WagmiProvider>
        {process.env.NODE_ENV === 'development' && <ReactQueryDevtools initialIsOpen={false} />}
      </PersistQueryClientProvider>
    </PrivyProvider>
  );
}
