'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import {
  BarChart3,
  Clock,
  KeyRound,
  Link2,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';

const STEPS: ReadonlyArray<{ n: number; title: string; body: string }> = [
  {
    n: 1,
    title: 'Link a read-only key',
    body: 'Connect a Kalshi API key with read-only scope. Revalon never gets trade permissions.',
  },
  {
    n: 2,
    title: 'Post a security deposit',
    body: 'Lock 20% of your position size as on-chain USDC. This backs the off-chain attestation.',
  },
  {
    n: 3,
    title: 'Borrow against positions',
    body: 'Draw USDC against your event-market positions — without closing them on Kalshi.',
  },
];

const FEATURES: ReadonlyArray<{ icon: typeof ShieldCheck; title: string; body: string }> = [
  {
    icon: Link2,
    title: 'Off-chain attestation',
    body: 'Kalshi is CFTC-regulated, so positions live off-chain. We verify them via signed API attestation.',
  },
  {
    icon: Wallet,
    title: '20% security deposit',
    body: 'A small on-chain USDC deposit secures every Kalshi-backed loan against settlement risk.',
  },
  {
    icon: ShieldCheck,
    title: 'Read-only & encrypted',
    body: 'Keys are read-only and envelope-encrypted with AES-256 + AWS KMS. We never trade for you.',
  },
];

export default function KalshiPage() {
  useEffect(() => {
    track.kalshiPageViewed();
  }, []);

  return (
    <div className="space-y-8">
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
          Borrow against your Kalshi event-market positions — the same floor-aware lending you get on
          Polymarket, adapted for a regulated exchange.
        </p>
      </header>

      {/* Heads-up banner */}
      <section className="reveal-section reveal-d-2">
        <div className="flex items-start gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--gold)_40%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_30%,var(--surface))] p-4">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-[var(--gold-text)]" aria-hidden />
          <div className="space-y-1">
            <p className="text-sm font-medium text-[var(--text)]">Not live yet</p>
            <p className="text-sm leading-relaxed text-[var(--text-muted)]">
              We&apos;re finishing the Kalshi attestation flow and on-chain security deposit. In the
              meantime you can borrow against Polymarket positions today.
            </p>
          </div>
        </div>
      </section>

      {/* How it will work */}
      <section className="reveal-section reveal-d-3 space-y-3">
        <h2 className="px-1 text-sm font-medium text-[var(--text)]">How it will work</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {STEPS.map((step) => (
            <Card key={step.n} className={surfacePremium}>
              <CardContent className="space-y-2 p-5">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface)] text-xs font-medium tabular-nums text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                  {step.n}
                </span>
                <p className="text-sm font-medium text-[var(--text)]">{step.title}</p>
                <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">{step.body}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Feature preview */}
      <section className="reveal-section reveal-d-4 grid gap-3 sm:grid-cols-3">
        {FEATURES.map((f) => {
          const Icon = f.icon;
          return (
            <Card key={f.title} className={surfacePremium}>
              <CardContent className="space-y-2 p-5">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--surface)] text-[var(--text-faint)] ring-1 ring-[color-mix(in_srgb,var(--text)_6%,transparent)]">
                  <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                </span>
                <p className="text-sm font-medium text-[var(--text)]">{f.title}</p>
                <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">{f.body}</p>
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* CTAs — honest: route users to what works today */}
      <section className="reveal-section reveal-d-5">
        <Card className={surfacePremium}>
          <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="flex items-center gap-2 text-sm font-medium text-[var(--text)]">
                <KeyRound className="h-4 w-4 text-[var(--text-faint)]" aria-hidden />
                Want Kalshi support?
              </p>
              <p className="text-[13px] text-[var(--text-muted)]">
                It&apos;s on the roadmap. For now, borrow against Polymarket positions.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button className="rounded-full px-6" asChild>
                <Link href="/borrow">Borrow on Polymarket</Link>
              </Button>
              <Button variant="secondary" className="rounded-full px-6" asChild>
                <Link href="/portfolio">Back to portfolio</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
