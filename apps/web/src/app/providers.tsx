'use client';

import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { WagmiProvider } from '@privy-io/wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useMemo } from 'react';
import { wagmiConfig } from '@/lib/wagmi';
import { DEFAULT_CHAIN_ID, PRIVY_APP_ID } from '@/lib/chains';
import { getClient } from '@/lib/api';
import { polygon, polygonAmoy } from 'wagmi/chains';
import { PrivyWalletAligner } from '@/components/PrivyWalletAligner';

function ApiBootstrap({ children }: { children: React.ReactNode }) {
  const { getAccessToken, authenticated } = usePrivy();
  // Must run during render, not in useEffect: React runs child effects (e.g. TanStack
  // Query fetching /me/profile) before parent effects, so a deferred registration
  // leaves the first requests without Authorization → 401.
  getClient(async () => (authenticated ? ((await getAccessToken()) ?? undefined) : undefined));
  return <>{children}</>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const queryClient = useMemo(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            retry: 1,
            refetchOnWindowFocus: false,
          },
        },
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
      <QueryClientProvider client={queryClient}>
        <WagmiProvider config={wagmiConfig}>
          <PrivyWalletAligner />
          <ApiBootstrap>{children}</ApiBootstrap>
        </WagmiProvider>
        {process.env.NODE_ENV === 'development' && <ReactQueryDevtools initialIsOpen={false} />}
      </QueryClientProvider>
    </PrivyProvider>
  );
}
