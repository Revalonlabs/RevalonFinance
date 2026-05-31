/**
 * Composable skeleton blocks for route `loading.tsx` files.
 *
 * Every block is a server component (no `'use client'`) so it streams as part
 * of the route's initial RSC payload — zero JS cost, no hydration. The shapes
 * mirror the real page chrome (`reveal-section`, `surfacePremium` cards) so
 * the transition between skeleton and real content is visually seamless.
 *
 * Use these in `loading.tsx` rather than ad-hoc divs — that way when the design
 * system shifts, every route's loading state updates in one place.
 */

import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';
import { cn } from '@/lib/utils';

/** Page hero — eyebrow, title, optional subtitle line. */
export function SkeletonHero({
  withSubtitle = true,
  className,
}: {
  withSubtitle?: boolean;
  className?: string;
}) {
  return (
    <section className={cn('reveal-section reveal-d-1 space-y-3', className)}>
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-12 w-72 sm:h-14 sm:w-96" />
      {withSubtitle ? <Skeleton className="h-4 w-full max-w-2xl" /> : null}
    </section>
  );
}

/** Overview card — two stat columns, footnote, pill CTAs (portfolio / earn / borrow). */
export function SkeletonOverviewCard({ delay = 2 }: { delay?: 2 | 3 | 4 | 5 | 6 }) {
  return (
    <Card className={cn(`reveal-section reveal-d-${delay}`, surfacePremium)}>
      <CardContent className="space-y-5 p-6">
        <Skeleton className="h-4 w-24" />
        <div className="grid gap-6 sm:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-9 w-36" />
              <Skeleton className="h-3 w-28" />
            </div>
          ))}
        </div>
        <Skeleton className="h-3 w-44" />
        <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
          <Skeleton className="h-11 w-28 rounded-full" />
          <Skeleton className="h-11 w-28 rounded-full" />
        </div>
      </CardContent>
    </Card>
  );
}

/** Tabbed deposit / withdraw form card on /earn. */
export function SkeletonFormCard({ delay = 3 }: { delay?: 2 | 3 | 4 | 5 | 6 }) {
  return (
    <Card className={cn(`reveal-section reveal-d-${delay}`, surfacePremium)}>
      <CardHeader className="space-y-2 border-b border-[var(--line)] pb-5">
        <Skeleton className="h-6 w-44" />
        <Skeleton className="h-4 w-56" />
      </CardHeader>
      <CardContent className="space-y-5 px-6 pb-8 pt-6">
        <div className="flex gap-2">
          <Skeleton className="h-10 w-28 rounded-lg" />
          <Skeleton className="h-10 w-28 rounded-lg" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <div className="flex gap-2">
            <Skeleton className="h-11 min-w-0 flex-1 rounded-xl" />
            <Skeleton className="h-11 w-16 rounded-full" />
          </div>
        </div>
        <Skeleton className="h-11 w-32 rounded-full" />
      </CardContent>
    </Card>
  );
}

/** Collapsed details strip — pool details on /earn. */
export function SkeletonCollapsibleRow({ delay = 5 }: { delay?: 2 | 3 | 4 | 5 | 6 }) {
  return (
    <Card className={cn(`reveal-section reveal-d-${delay} rounded-2xl`, surfacePremium)}>
      <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-4 w-4 rounded-sm" />
      </div>
    </Card>
  );
}

/** N-column metric grid (default 4). Each tile mirrors `DashboardMetric`. */
export function SkeletonMetricGrid({ cols = 4 }: { cols?: 2 | 3 | 4 | 8 }) {
  const gridClass =
    cols === 2
      ? 'md:grid-cols-2'
      : cols === 3
        ? 'md:grid-cols-3'
        : cols === 8
          ? 'md:grid-cols-4 lg:grid-cols-4'
          : 'md:grid-cols-2 lg:grid-cols-4';

  return (
    <section className={cn('reveal-section reveal-d-2 grid gap-4', gridClass)}>
      {Array.from({ length: cols }).map((_, i) => (
        <Card key={i} className={surfacePremium}>
          <CardContent className="p-6">
            <div className="flex gap-4">
              <Skeleton className="h-11 w-11 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-3">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-8 w-32" />
                <Skeleton className="h-3 w-full max-w-[16rem]" />
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

/** Two-column section of large cards — e.g. "Active loans" + "Protocol pulse". */
export function SkeletonTwoColumn({ delay = 3 }: { delay?: 2 | 3 | 4 | 5 | 6 }) {
  return (
    <section className={cn('reveal-section grid gap-5 lg:grid-cols-2', `reveal-d-${delay}`)}>
      <SkeletonCard rows={4} />
      <SkeletonCard rows={4} />
    </section>
  );
}

/** Generic card with header + N body lines. */
export function SkeletonCard({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <Card className={cn(surfacePremium, className)}>
      <CardHeader className="pb-4">
        <Skeleton className="h-5 w-40" />
      </CardHeader>
      <CardContent className="space-y-4 px-6 pb-6 pt-0">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-4 w-1/4" />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/** A row of pill-shaped CTA buttons. */
export function SkeletonActionRow({
  count = 4,
  delay = 4,
}: {
  count?: number;
  delay?: 2 | 3 | 4 | 5 | 6;
}) {
  return (
    <section className={cn('reveal-section flex flex-wrap gap-3', `reveal-d-${delay}`)}>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} className="h-11 w-44 rounded-full" />
      ))}
    </section>
  );
}

/** Table-like card with N rows × cols, typical width. */
export function SkeletonTable({
  rows = 5,
  cols = 4,
  delay = 6,
}: {
  rows?: number;
  cols?: number;
  delay?: 2 | 3 | 4 | 5 | 6;
}) {
  return (
    <Card className={cn(`reveal-section ${surfacePremium} overflow-hidden`, `reveal-d-${delay}`)}>
      <CardHeader className="flex flex-row items-center justify-between border-b border-[var(--line)] pb-5">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-3 w-32" />
      </CardHeader>
      <CardContent className="px-0 pb-0 pt-0">
        <div className="overflow-x-auto">
          {/* Header */}
          <div
            className="grid border-b border-[var(--line)] bg-[var(--surface)] px-6 py-3"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: cols }).map((_, i) => (
              <Skeleton key={i} className="h-3 w-20" />
            ))}
          </div>
          {/* Rows */}
          {Array.from({ length: rows }).map((_, r) => (
            <div
              key={r}
              className="grid border-t border-[var(--line)] px-6 py-5"
              style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: cols }).map((_, c) => (
                <Skeleton
                  key={c}
                  className={cn('h-4', c === 0 ? 'w-3/4' : 'w-1/2 justify-self-end')}
                />
              ))}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
