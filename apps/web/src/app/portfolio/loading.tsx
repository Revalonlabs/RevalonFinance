/**
 * Streaming skeleton for /portfolio.
 *
 * Mirrors PortfolioView's authenticated layout: hero, 4 metric cards,
 * 2-col "Active loans + Protocol pulse", 4 CTA buttons, lending position card,
 * and the position-legs table. Renders within ~1 RTT of click so the user
 * never sees the previous page frozen during nav.
 */

import {
  SkeletonHero,
  SkeletonMetricGrid,
  SkeletonTwoColumn,
  SkeletonActionRow,
  SkeletonCard,
  SkeletonTable,
} from '@/components/skeletons/blocks';

export default function PortfolioLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonMetricGrid cols={4} />
      <SkeletonTwoColumn delay={3} />
      <SkeletonActionRow count={4} delay={4} />
      <SkeletonCard rows={4} className="reveal-section reveal-d-5" />
      <SkeletonTable rows={4} cols={6} delay={6} />
    </div>
  );
}
