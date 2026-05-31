/**
 * Streaming skeleton for /earn — hero, overview card, deposit form, nav links,
 * and collapsed pool details.
 */

import {
  SkeletonHero,
  SkeletonOverviewCard,
  SkeletonFormCard,
  SkeletonActionRow,
  SkeletonCollapsibleRow,
} from '@/components/skeletons/blocks';

export default function EarnLoading() {
  return (
    <div className="space-y-8 pb-20">
      <SkeletonHero />
      <SkeletonOverviewCard delay={2} />
      <SkeletonFormCard delay={3} />
      <SkeletonActionRow count={3} delay={4} />
      <SkeletonCollapsibleRow delay={5} />
    </div>
  );
}
