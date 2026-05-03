'use client';

import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { WagmiProvider } from '@privy-io/wagmi';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useEffect, useMemo } from 'react';
import { wagmiConfig } from '@/lib/wagmi';
import { DEFAULT_CHAIN_ID, PRIVY_APP_ID } from '@/lib/chains';
import { getClient } from '@/lib/api';
import { polygon, polygonAmoy } from 'wagmi/chains';

function ApiBootstrap({ children }: { children: React.ReactNode }) {
  const { getAccessToken, authenticated } = usePrivy();
  useEffect(() => {
    getClient(async () => (authenticated ? (await getAccessToken()) ?? undefined : undefined));
  }, [authenticated, getAccessToken]);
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
          theme: 'dark',
          accentColor: '#9021f5',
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
          <ApiBootstrap>{children}</ApiBootstrap>
        </WagmiProvider>
        {process.env.NODE_ENV === 'development' && <ReactQueryDevtools initialIsOpen={false} />}
      </QueryClientProvider>
    </PrivyProvider>
  );
}
