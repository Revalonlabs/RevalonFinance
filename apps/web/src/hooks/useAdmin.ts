'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Admin } from '@revalon/sdk';
import type { MarketAllowlistEntry } from '@revalon/types';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';

export function useSystemStatus() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['system-status'],
    enabled: authenticated && hasToken,
    queryFn: () => Admin.getSystemStatus(getClient()),
    staleTime: 20_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}

export function useMarkets() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['markets'],
    enabled: authenticated && hasToken,
    queryFn: () => Admin.listMarkets(getClient()),
  });
}

export function useUpsertMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MarketAllowlistEntry) => Admin.upsertMarket(getClient(), body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['markets'] }),
  });
}

export function useAuditEvents() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['audit-events'],
    enabled: authenticated && hasToken,
    queryFn: () => Admin.listAuditEvents(getClient()),
    refetchInterval: 60_000,
  });
}

export function useShadowAnalyse() {
  return useMutation({
    mutationFn: (body: { address: string; source: 'polymarket' | 'kalshi' }) =>
      Admin.shadowAnalyse(getClient(), body),
  });
}

export function useActiveDriftAlerts() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['drift-alerts'],
    enabled: authenticated && hasToken,
    queryFn: () => Admin.listActiveDriftAlerts(getClient()),
    refetchInterval: 30_000,
  });
}

export function useCategoryUtilisation() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['category-utilisation'],
    enabled: authenticated && hasToken,
    queryFn: () => Admin.listCategoryUtilisation(getClient()),
    refetchInterval: 60_000,
  });
}
