/**
 * Streaming skeleton for /borrow — hero, overview card, loan form + quote columns.
 */

import { SkeletonHero, SkeletonOverviewCard, SkeletonCard } from '@/components/skeletons/blocks';

export default function BorrowLoading() {
  return (
    <div className="space-y-8 pb-20">
      <SkeletonHero />
      <SkeletonOverviewCard delay={2} />
      <section className="reveal-section reveal-d-3 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <SkeletonCard rows={6} />
        <SkeletonCard rows={5} />
      </section>
    </div>
  );
}
