import type { PortfolioSnapshot } from '@revalon/types';

/** Populated by `beforeInteractive` boot script + TanStack persist rehydrate. */
export type RevalonBootGlobal = {
  prefetchedPortfolio?: {
    address: string;
    data: PortfolioSnapshot;
    at: number;
  };
};

declare global {
  interface Window {
    __REVALON_BOOT__?: RevalonBootGlobal;
  }
}

/** Speculative GET /portfolio/:addr — same-origin, valid only when `address` matches. */
export function readBootstrappedPortfolio(
  address: string | undefined,
): PortfolioSnapshot | undefined {
  if (typeof window === 'undefined' || !address) return undefined;
  const p = window.__REVALON_BOOT__?.prefetchedPortfolio;
  if (!p || p.address !== address.toLowerCase()) return undefined;
  const age = Date.now() - p.at;
  if (age > 120_000) return undefined;
  return p.data;
}

export function readBootstrappedPortfolioUpdatedAt(
  address: string | undefined,
): number | undefined {
  if (typeof window === 'undefined' || !address) return undefined;
  const p = window.__REVALON_BOOT__?.prefetchedPortfolio;
  if (!p || p.address !== address.toLowerCase()) return undefined;
  return p.at;
}
