'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Admin } from '@revalon/sdk';
import type { MarketAllowlistEntry } from '@revalon/types';
import { getClient } from '@/lib/api';

export function useSystemStatus() {
  return useQuery({
    queryKey: ['system-status'],
    queryFn: () => Admin.getSystemStatus(getClient()),
    refetchInterval: 60_000,
  });
}

export function useMarkets() {
  return useQuery({
    queryKey: ['markets'],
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
  return useQuery({
    queryKey: ['audit-events'],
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
  return useQuery({
    queryKey: ['drift-alerts'],
    queryFn: () => Admin.listActiveDriftAlerts(getClient()),
    refetchInterval: 30_000,
  });
}

export function useCategoryUtilisation() {
  return useQuery({
    queryKey: ['category-utilisation'],
    queryFn: () => Admin.listCategoryUtilisation(getClient()),
    refetchInterval: 60_000,
  });
}
