/**
 * Streaming skeleton for /rewards.
 */

import { SkeletonHero, SkeletonMetricGrid, SkeletonCard } from '@/components/skeletons/blocks';

export default function RewardsLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonMetricGrid cols={4} />
      <SkeletonCard rows={6} className="reveal-section reveal-d-3" />
    </div>
  );
}
