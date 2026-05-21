'use client';

import { useLayoutEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useWalletAddress } from '@/hooks/useWallet';

/**
 * Hydrates TanStack cache from the `beforeInteractive` speculative portfolio fetch
 * as soon as Privy resolves the same address — avoids waiting for React Query to
 * duplicate a request that may already be in-flight or completed.
 */
export function PortfolioBootSeed() {
  const qc = useQueryClient();
  const wallet = useWalletAddress();

  useLayoutEffect(() => {
    if (!wallet) return;
    const boot =
      typeof window !== 'undefined' ? window.__REVALON_BOOT__?.prefetchedPortfolio : undefined;
    if (!boot || boot.address !== wallet || !boot.data) return;
    const key = ['portfolio', wallet] as const;
    if (!qc.getQueryData(key)) {
      qc.setQueryData(key, boot.data);
    }
  }, [wallet, qc]);

  return null;
}
