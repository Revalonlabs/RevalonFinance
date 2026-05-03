'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Admin } from '@revalon/sdk';
import type { MarketAllowlistEntry } from '@revalon/types';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';

export function useSystemStatus() {
  const { authenticated } = usePrivy();
  return useQuery({
    queryKey: ['system-status'],
    enabled: authenticated,
    queryFn: () => Admin.getSystemStatus(getClient()),
    refetchInterval: 60_000,
  });
}

export function useMarkets() {
  const { authenticated } = usePrivy();
  return useQuery({
    queryKey: ['markets'],
    enabled: authenticated,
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
  return useQuery({
    queryKey: ['audit-events'],
    enabled: authenticated,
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
  return useQuery({
    queryKey: ['drift-alerts'],
    enabled: authenticated,
    queryFn: () => Admin.listActiveDriftAlerts(getClient()),
    refetchInterval: 30_000,
  });
}

export function useCategoryUtilisation() {
  const { authenticated } = usePrivy();
  return useQuery({
    queryKey: ['category-utilisation'],
    enabled: authenticated,
    queryFn: () => Admin.listCategoryUtilisation(getClient()),
    refetchInterval: 60_000,
  });
}
