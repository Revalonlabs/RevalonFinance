'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Portfolio } from '@revalon/sdk';
import { getClient } from '@/lib/api';
import { readBootstrappedPortfolio, readBootstrappedPortfolioUpdatedAt } from '@/lib/revalon-boot';

/** GET /portfolio already re-fetches chain state server-side (same handler as POST /refresh). */
const PORTFOLIO_POLL_MS = 30_000;

export function usePortfolio(address: string | undefined) {
  const bootData = address ? readBootstrappedPortfolio(address) : undefined;
  const bootAt = address ? readBootstrappedPortfolioUpdatedAt(address) : undefined;

  return useQuery({
    queryKey: ['portfolio', address],
    enabled: !!address,
    queryFn: () => Portfolio.getPortfolio(getClient(), address!),
    ...(bootData !== undefined
      ? {
          initialData: bootData,
          ...(bootAt !== undefined ? { initialDataUpdatedAt: bootAt } : {}),
        }
      : {}),
    staleTime: 12_000,
    gcTime: 1000 * 60 * 30,
    refetchInterval: PORTFOLIO_POLL_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
  });
}
