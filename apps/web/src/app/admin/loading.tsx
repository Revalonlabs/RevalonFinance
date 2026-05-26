/**
 * Streaming skeleton for /admin — system status, drift alerts, audit log.
 */

import { SkeletonHero, SkeletonMetricGrid, SkeletonTable } from '@/components/skeletons/blocks';

export default function AdminLoading() {
  return (
    <div className="space-y-10 pb-20">
      <SkeletonHero />
      <SkeletonMetricGrid cols={4} />
      <SkeletonTable rows={6} cols={5} delay={3} />
      <SkeletonTable rows={8} cols={4} delay={4} />
    </div>
  );
}
