/**
 * Streaming skeleton for /settings.
 */

import { SkeletonHero, SkeletonCard } from '@/components/skeletons/blocks';

export default function SettingsLoading() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 pb-20">
      <SkeletonHero withSubtitle={false} />
      <SkeletonCard rows={4} className="reveal-section reveal-d-2" />
      <SkeletonCard rows={3} className="reveal-section reveal-d-3" />
      <SkeletonCard rows={3} className="reveal-section reveal-d-4" />
    </div>
  );
}
