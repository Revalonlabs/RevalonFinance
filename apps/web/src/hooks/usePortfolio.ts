'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Portfolio } from '@revalon/sdk';
import { getClient } from '@/lib/api';

export function usePortfolio(address: string | undefined) {
  return useQuery({
    queryKey: ['portfolio', address],
    enabled: !!address,
    queryFn: () => Portfolio.getPortfolio(getClient(), address!),
    staleTime: 30_000,
  });
}

export function useRefreshPortfolio() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (address: string) => Portfolio.refreshPortfolio(getClient(), address),
    onSuccess: (_data, address) => {
      qc.invalidateQueries({ queryKey: ['portfolio', address] });
    },
  });
}
