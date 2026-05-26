/**
 * Loans route — RSC shell.
 *
 * Prefetches the user's loans + portfolio on the server so the dashboard
 * hydrates without an extra round-trip.
 *
 * Spec reference: §9 RSC + Streaming.
 */
import { HydrationBoundary } from '@tanstack/react-query';

import { getServerSidePrivyToken, getServerSideWalletAddress } from '@/lib/auth/server';
import { prefetchLoans } from '@/lib/prefetch/server';

import LoansView from './LoansView';

export default async function LoansPage() {
  const [address, token] = await Promise.all([
    getServerSideWalletAddress(),
    getServerSidePrivyToken(),
  ]);
  const { dehydratedState } = await prefetchLoans(address, token);
  return (
    <HydrationBoundary state={dehydratedState}>
      <LoansView />
    </HydrationBoundary>
  );
}
