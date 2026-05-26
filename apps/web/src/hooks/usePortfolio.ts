'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Portfolio } from '@revalon/sdk';
import { getClient } from '@/lib/api';
import { readBootstrappedPortfolio, readBootstrappedPortfolioUpdatedAt } from '@/lib/revalon-boot';
import { useAnyLoanSettling } from '@/lib/loan-settle-tracker';

/**
 * GET /portfolio already re-fetches chain state server-side. RealtimeProvider
 * pushes `loan.opened` / `loan.repaid` events that invalidate this query, so
 * the steady-state interval is a 5-minute safety net only.
 */
const PORTFOLIO_POLL_MS = 5 * 60_000;
// While the user has a settling repay/liquidation in flight, drop to a 3s
// poll so the borrowable + outstanding-debt counters on the dashboard flip
// within seconds of the on-chain confirmation. The tracker auto-expires
// after 60s so we don't sit at 3s polling forever.
const PORTFOLIO_SETTLING_POLL_MS = 3_000;

export function usePortfolio(address: string | undefined) {
  const bootData = address ? readBootstrappedPortfolio(address) : undefined;
  const bootAt = address ? readBootstrappedPortfolioUpdatedAt(address) : undefined;
  const settlingAny = useAnyLoanSettling();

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
    // Portfolio is push-updated via SSE (`portfolio.changed`, `loan.opened`,
    // `loan.repaid`). 60s is a safety net for the rare case where SSE
    // disconnected mid-update; settling phases bump us to 3s.
    staleTime: 60_000,
    gcTime: 1000 * 60 * 30,
    refetchInterval: settlingAny ? PORTFOLIO_SETTLING_POLL_MS : PORTFOLIO_POLL_MS,
    placeholderData: keepPreviousData,
  });
}
