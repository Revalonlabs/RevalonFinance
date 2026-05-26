/**
 * Portfolio route — RSC shell.
 *
 * We prefetch the user's portfolio + pool stats on the server so the page
 * hydrates with data already in the TanStack Query cache. The actual UI is
 * a client component (PortfolioView) — only the prefetch + hydration glue
 * lives here.
 *
 * Spec reference: §9 RSC + Streaming.
 */
import { HydrationBoundary } from '@tanstack/react-query';

import { getServerSidePrivyToken, getServerSideWalletAddress } from '@/lib/auth/server';
import { prefetchPortfolio } from '@/lib/prefetch/server';

import PortfolioView from './PortfolioView';

export default async function PortfolioPage() {
  const [address, token] = await Promise.all([
    getServerSideWalletAddress(),
    getServerSidePrivyToken(),
  ]);
  const { dehydratedState } = await prefetchPortfolio(address, token);
  return (
    <HydrationBoundary state={dehydratedState}>
      <PortfolioView />
    </HydrationBoundary>
  );
}
