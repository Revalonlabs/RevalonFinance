/**
 * Streaming skeleton for /kalshi — hero, status banner, CTA card.
 */

import { SkeletonHero, SkeletonCard } from '@/components/skeletons/blocks';
import { Skeleton } from '@/components/ui/skeleton';
import { surfacePremium } from '@/lib/chrome';

export default function KalshiLoading() {
  return (
    <div className="space-y-8 pb-20">
      <SkeletonHero />
      <div
        className={`reveal-section reveal-d-2 rounded-2xl border border-[var(--line)] ${surfacePremium} p-4`}
      >
        <div className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
      </div>
      <SkeletonCard rows={2} className="reveal-section reveal-d-3" />
    </div>
  );
}
