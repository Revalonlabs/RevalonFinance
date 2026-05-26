/**
 * Streaming skeleton for /loans — hero + loan-book table.
 */

import { SkeletonHero, SkeletonTable } from '@/components/skeletons/blocks';

export default function LoansLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonTable rows={5} cols={5} delay={2} />
    </div>
  );
}
