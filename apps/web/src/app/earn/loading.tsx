/**
 * Streaming skeleton for /earn — hero, 8 pool metrics, deposit + position cards,
 * and a tall APY chart placeholder.
 */

import { SkeletonHero, SkeletonMetricGrid, SkeletonCard } from '@/components/skeletons/blocks';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';

export default function EarnLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonMetricGrid cols={8} />
      <section className="reveal-section reveal-d-3 grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <SkeletonCard rows={5} />
        <SkeletonCard rows={4} />
      </section>
      <Card className={`reveal-section reveal-d-4 ${surfacePremium}`}>
        <CardHeader className="pb-4">
          <Skeleton className="h-5 w-44" />
        </CardHeader>
        <CardContent className="px-6 pb-6 pt-0">
          <Skeleton className="h-64 w-full rounded-2xl" />
        </CardContent>
      </Card>
    </div>
  );
}
