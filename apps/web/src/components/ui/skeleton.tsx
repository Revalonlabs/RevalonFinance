/**
 * Skeleton — low-contrast shimmer block used by route `loading.tsx` files to
 * give navigation instant visual feedback while the server payload streams.
 *
 * Server component (no `'use client'`) so it streams in the initial RSC payload
 * with zero JS cost. The shimmer is driven by a CSS keyframe defined in
 * globals.css (`.revalon-skeleton::after`), so it works during the brief
 * window before any React hydration completes.
 */

import { cn } from '@/lib/utils';

export function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      role="presentation"
      aria-hidden="true"
      className={cn('revalon-skeleton', className)}
      {...props}
    />
  );
}
