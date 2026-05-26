/**
 * Streaming skeleton for /borrow — hero, pool liquidity strip, and the
 * two-column loan parameters + quote summary layout.
 */

import { SkeletonHero, SkeletonCard } from '@/components/skeletons/blocks';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';

export default function BorrowLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <Card className={`reveal-section reveal-d-2 ${surfacePremium}`}>
        <CardHeader className="pb-4">
          <Skeleton className="h-4 w-32" />
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 px-6 pb-6 pt-0 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-7 w-24" />
            </div>
          ))}
        </CardContent>
      </Card>
      <section className="reveal-section reveal-d-3 grid gap-5 lg:grid-cols-[1fr_1fr]">
        <SkeletonCard rows={6} />
        <SkeletonCard rows={6} />
      </section>
    </div>
  );
}
