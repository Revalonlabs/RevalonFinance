/**
 * Earn route — RSC shell.
 *
 * Prefetches pool stats + the user's lender position (when authenticated) so
 * the page can render the deposit form and tier summary without a loading
 * waterfall.
 *
 * Spec reference: §9 RSC + Streaming.
 */
import { HydrationBoundary } from '@tanstack/react-query';

import { getServerSidePrivyToken, getServerSideWalletAddress } from '@/lib/auth/server';
import { isE2eSkipRscPrefetch } from '@/lib/e2e';
import { prefetchEarn } from '@/lib/prefetch/server';

import EarnView from './EarnView';

export default async function EarnPage() {
  if (isE2eSkipRscPrefetch()) {
    return <EarnView />;
  }
  const [address, token] = await Promise.all([
    getServerSideWalletAddress(),
    getServerSidePrivyToken(),
  ]);
  const { dehydratedState } = await prefetchEarn(address, token);
  return (
    <HydrationBoundary state={dehydratedState}>
      <EarnView />
    </HydrationBoundary>
  );
}
