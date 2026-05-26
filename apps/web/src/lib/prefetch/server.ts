/**
 * Server-side prefetch helpers — populate TanStack Query cache during the
 * RSC pass so the client hydrates with data immediately.
 *
 * Spec reference: §9 RSC + Streaming.
 *
 * Usage in an `app/<route>/page.tsx`:
 *
 *   const { dehydratedState } = await prefetchPortfolio(addr, token);
 *   return (
 *     <HydrationBoundary state={dehydratedState}>
 *       <PortfolioView />
 *     </HydrationBoundary>
 *   );
 */
import { dehydrate, QueryClient } from '@tanstack/react-query';

interface PrefetchResult {
  queryClient: QueryClient;
  dehydratedState: ReturnType<typeof dehydrate>;
}

function apiBaseUrl(): string {
  return (process.env.REVALON_INTERNAL_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? '').replace(
    /\/$/,
    '',
  );
}

async function fetchAuthed(path: string, token?: string): Promise<unknown> {
  const base = apiBaseUrl();
  const url = `${base}${path}`;
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    // RSC prefetch — never cache the auth-bound payload across users.
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Prefetch ${path} failed: ${res.status}`);
  }
  return res.json();
}

export async function prefetchPortfolio(
  address: string | undefined,
  token: string | undefined,
): Promise<PrefetchResult> {
  const queryClient = new QueryClient();
  if (address && token) {
    // Promise.allSettled — never block the RSC stream if one endpoint is slow.
    await Promise.allSettled([
      queryClient.prefetchQuery({
        queryKey: ['portfolio', address],
        queryFn: () => fetchAuthed(`/api/v1/portfolio/${address}`, token),
      }),
      queryClient.prefetchQuery({
        queryKey: ['pool-stats'],
        queryFn: () => fetchAuthed('/api/v1/pool/stats', token),
      }),
    ]);
  }
  return { queryClient, dehydratedState: dehydrate(queryClient) };
}

export async function prefetchLoans(
  address: string | undefined,
  token: string | undefined,
): Promise<PrefetchResult> {
  const queryClient = new QueryClient();
  if (address && token) {
    await Promise.allSettled([
      queryClient.prefetchQuery({
        queryKey: ['loans', address],
        queryFn: () => fetchAuthed(`/api/v1/loans?borrower=${address}`, token),
      }),
      queryClient.prefetchQuery({
        queryKey: ['portfolio', address],
        queryFn: () => fetchAuthed(`/api/v1/portfolio/${address}`, token),
      }),
    ]);
  }
  return { queryClient, dehydratedState: dehydrate(queryClient) };
}

export async function prefetchEarn(
  address: string | undefined,
  token: string | undefined,
): Promise<PrefetchResult> {
  const queryClient = new QueryClient();
  await Promise.allSettled([
    queryClient.prefetchQuery({
      queryKey: ['pool-stats'],
      queryFn: () => fetchAuthed('/api/v1/pool/stats'),
    }),
    queryClient.prefetchQuery({
      queryKey: ['apy-history', 30],
      queryFn: () => fetchAuthed('/api/v1/pool/apy-history?days=30'),
    }),
    ...(address && token
      ? [
          queryClient.prefetchQuery({
            queryKey: ['lender-position', address],
            queryFn: () => fetchAuthed(`/api/v1/pool/position/${address}`, token),
          }),
        ]
      : []),
  ]);
  return { queryClient, dehydratedState: dehydrate(queryClient) };
}
