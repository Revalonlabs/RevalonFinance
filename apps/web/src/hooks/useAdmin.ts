'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Admin, Invites, RevalonAPIError } from '@revalon/sdk';
import type { CreateInviteRequest, MarketAllowlistEntry } from '@revalon/types';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';

/**
 * Authoritative admin check: probes a cheap admin endpoint and reports whether
 * the API authorises this session. This is the source of truth for the /admin
 * route guard — it stays consistent with the server's ADMIN_WALLET_ADDRESSES
 * regardless of any client-side env, so admin works whether you connect an
 * embedded wallet or an external one (MetaMask/Backpack/…).
 */
export function useAdminAccess() {
  const { ready, authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  const enabled = ready && authenticated && hasToken;
  const q = useQuery({
    queryKey: ['admin-access'],
    enabled,
    queryFn: () => Admin.getSystemStatus(getClient()),
    staleTime: 30_000,
    retry: (count, err) => {
      // Never retry on auth failures — a 403 means "not admin", not a blip.
      if (
        err instanceof RevalonAPIError &&
        (err.code === 'forbidden' || err.code === 'unauthorized')
      ) {
        return false;
      }
      return count < 2;
    },
  });
  const forbidden =
    q.error instanceof RevalonAPIError &&
    (q.error.code === 'forbidden' || q.error.code === 'unauthorized');
  return {
    ready,
    authenticated,
    needsAuth: ready && !authenticated,
    checking: enabled && (q.isLoading || q.isPending) && !q.isError && !q.isSuccess,
    isAdmin: q.isSuccess,
    forbidden,
    otherError: q.error && !forbidden ? q.error : null,
  };
}

export function useSystemStatus() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['system-status'],
    enabled: authenticated && hasToken,
    queryFn: () => Admin.getSystemStatus(getClient()),
    staleTime: 20_000,
    refetchInterval: 60_000,
  });
}

export function useAllowlistConditions() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['allowlist-conditions'],
    enabled: authenticated && hasToken,
    queryFn: () => Admin.listMarkets(getClient()),
  });
}

export function useUpsertMarket() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: MarketAllowlistEntry) => Admin.upsertMarket(getClient(), body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['allowlist-conditions'] }),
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

/* ─────────────  Private-beta invites  ───────────── */

export function useInvites() {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['invites'],
    enabled: authenticated && hasToken,
    queryFn: () => Invites.listInvites(getClient()),
    staleTime: 10_000,
  });
}

export function useCreateInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateInviteRequest) => Invites.createInvite(getClient(), body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invites'] }),
  });
}

export function useCreateInvitesBulk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (count: number) => Invites.createInvitesBulk(getClient(), { count }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invites'] }),
  });
}

export function useResendInvite() {
  return useMutation({
    mutationFn: ({ code, email }: { code: string; email: string }) =>
      Invites.resendInvite(getClient(), code, email),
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

/**
 * ─────────  Testnet liquidation harness  ─────────
 *
 * Each mutation calls a /admin/testnet/* endpoint that submits an on-chain
 * tx through the keeper hot wallet. After a successful response we
 * invalidate the loan + portfolio caches so the SSE-driven UI flips state
 * promptly (the reconciler indexes the resulting event within a few blocks).
 */

export function useTestnetSetGracePeriod() {
  return useMutation({
    mutationFn: (seconds: number) => Admin.testnetSetGracePeriod(getClient(), seconds),
  });
}

export function useTestnetForceOverdue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (loanId: string) => Admin.testnetForceOverdue(getClient(), loanId),
    onSuccess: (_data, loanId) => {
      qc.invalidateQueries({ queryKey: ['loan', loanId] });
      qc.invalidateQueries({ queryKey: ['loans'] });
    },
  });
}

export function useTestnetExecutePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Admin.TestnetExecutePlanRequest) =>
      Admin.testnetExecutePlan(getClient(), body),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['loan', vars.loanId] });
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['pool-stats'] });
    },
  });
}
