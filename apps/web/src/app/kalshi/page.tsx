'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { BarChart3, Clock, KeyRound } from 'lucide-react';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';

export default function KalshiPage() {
  useEffect(() => {
    track.kalshiPageViewed();
  }, []);

  return (
    <div className="space-y-8 pb-20">
      <header className="reveal-section reveal-d-1 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            <BarChart3 className="h-5 w-5" strokeWidth={1.75} aria-hidden />
          </span>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
            Kalshi
          </h1>
          <Badge
            variant="default"
            className="gap-1.5 rounded-full border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_55%,var(--surface))] font-normal normal-case tracking-normal text-[var(--gold-text)]"
          >
            <Clock className="h-3 w-3" aria-hidden />
            Coming soon
          </Badge>
        </div>
        <p className="max-w-xl text-sm leading-relaxed text-[var(--text-muted)]">
          Borrow cash using your Kalshi trades — coming soon.
        </p>
      </header>

      <section className="reveal-section reveal-d-2">
        <div className="flex items-start gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--gold)_40%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_30%,var(--surface))] p-4">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-[var(--gold-text)]" aria-hidden />
          <div className="space-y-1">
            <p className="text-sm font-medium text-[var(--text)]">Coming soon</p>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              Kalshi isn&apos;t ready yet. You can borrow with Polymarket now.
            </p>
          </div>
        </div>
      </section>

      <section className="reveal-section reveal-d-3">
        <Card className={surfacePremium}>
          <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="flex items-center gap-2 text-sm font-medium text-[var(--text)]">
                <KeyRound className="h-4 w-4 text-[var(--text-faint)]" aria-hidden />
                Want to borrow now?
              </p>
              <p className="text-[13px] text-[var(--text-muted)]">Polymarket works today.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" className="rounded-full" asChild>
                <Link href="/borrow">Borrow with Polymarket</Link>
              </Button>
              <Button variant="secondary" size="lg" className="rounded-full" asChild>
                <Link href="/portfolio">Portfolio</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
