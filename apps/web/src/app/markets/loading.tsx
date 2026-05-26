/**
 * Streaming skeleton for /markets.
 */

import { SkeletonHero, SkeletonTable } from '@/components/skeletons/blocks';

export default function MarketsLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonTable rows={6} cols={4} delay={2} />
    </div>
  );
}
