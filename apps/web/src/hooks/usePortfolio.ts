'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Portfolio } from '@revalon/sdk';
import { getClient } from '@/lib/api';

/** GET /portfolio already re-fetches chain state server-side (same handler as POST /refresh). */
const PORTFOLIO_POLL_MS = 30_000;

export function usePortfolio(address: string | undefined) {
  return useQuery({
    queryKey: ['portfolio', address],
    enabled: !!address,
    queryFn: () => Portfolio.getPortfolio(getClient(), address!),
    staleTime: 12_000,
    refetchInterval: PORTFOLIO_POLL_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    placeholderData: keepPreviousData,
  });
}
