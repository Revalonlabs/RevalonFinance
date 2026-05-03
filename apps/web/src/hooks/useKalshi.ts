'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Kalshi } from '@revalon/sdk';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';

export function useKalshiPositions(address: string | undefined) {
  const { authenticated } = usePrivy();
  return useQuery({
    queryKey: ['kalshi-positions', address],
    enabled: !!address && authenticated,
    queryFn: () => Kalshi.getKalshiPositions(getClient(), address!),
  });
}

export function useStoreKalshiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { address: string; apiKey: string; subAccountId?: string }) =>
      Kalshi.storeKalshiApiKey(getClient(), body),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['kalshi-positions', vars.address] });
    },
  });
}

export function useKalshiSnapshot() {
  return useMutation({
    mutationFn: (address: string) =>
      Kalshi.createKalshiSnapshot(getClient(), { address }),
  });
}
