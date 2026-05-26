/**
 * Streaming skeleton for /kalshi.
 */

import { SkeletonHero, SkeletonCard } from '@/components/skeletons/blocks';

export default function KalshiLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonCard rows={5} className="reveal-section reveal-d-2" />
      <SkeletonCard rows={4} className="reveal-section reveal-d-3" />
    </div>
  );
}
