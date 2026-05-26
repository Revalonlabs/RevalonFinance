/**
 * Streaming skeleton for /earn/positions.
 */

import { SkeletonHero, SkeletonTable } from '@/components/skeletons/blocks';

export default function EarnPositionsLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonTable rows={4} cols={4} delay={2} />
    </div>
  );
}
