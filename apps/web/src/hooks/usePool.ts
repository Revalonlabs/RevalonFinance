'use client';
import { useQuery } from '@tanstack/react-query';
import { Pool } from '@revalon/sdk';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';

export function usePoolStats() {
  return useQuery({
    queryKey: ['pool-stats'],
    queryFn: () => Pool.getPoolStats(getClient()),
    refetchInterval: 30_000,
  });
}

export function useApyHistory(days = 30) {
  return useQuery({
    queryKey: ['apy-history', days],
    queryFn: () => Pool.getApyHistory(getClient(), days),
  });
}

export function useLenderPosition(address: string | undefined) {
  const { authenticated } = usePrivy();
  return useQuery({
    queryKey: ['lender-position', address],
    enabled: !!address && authenticated,
    queryFn: () => Pool.getLenderPosition(getClient(), address!),
  });
}
