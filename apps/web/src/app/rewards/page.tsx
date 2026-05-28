'use client';

import Link from 'next/link';
import { ChevronRight, Flame, Gem, History, TrendingUp, Trophy, Users } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { SnapshotMetric } from '@/components/layout/SnapshotMetric';
import { TooltipProvider } from '@/components/ui/tooltip';
import { surfacePremium } from '@/lib/chrome';

const TIERS: ReadonlyArray<{ name: string; range: string; perks: string[]; active?: boolean }> = [
  {
    name: 'Bronze',
    range: '0–999 pts',
    perks: ['1× points', 'Standard APY', 'Referral link'],
  },
  {
    name: 'Silver',
    range: '1,000–4,999 pts',
    perks: ['1.25× points', '10% fee rebate', 'Priority queue'],
  },
  {
    name: 'Gold',
    range: '5,000–9,999 pts',
    perks: ['1.5× points', '20% fee rebate', 'Higher borrow cap'],
    active: true,
  },
  {
    name: 'Platinum',
    range: '10,000+ pts',
    perks: ['2× points', '30% fee rebate', 'Governance + private channel'],
  },
];

const EARN_WAYS: ReadonlyArray<{ icon: typeof Flame; label: string; detail: string }> = [
  { icon: TrendingUp, label: 'Borrow & lend', detail: 'Points scale with active volume' },
  { icon: Users, label: 'Refer friends', detail: '+500 pts when they fund $100' },
  { icon: Flame, label: 'Daily streaks', detail: 'Bonuses at 7d / 14d / 30d / 60d' },
];

export default function RewardsPage() {
  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-8">
        <header className="reveal-section reveal-d-1 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
              <Trophy
                className="h-6 w-6 shrink-0 text-[var(--text-muted)]"
                strokeWidth={1.75}
                aria-hidden
              />
              Rewards
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Earn points for borrowing, lending, and referrals. Epoch 01 ends Jun 30.
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_55%,var(--surface))] px-3.5 py-1.5 text-[var(--gold-text)]">
            <Gem className="h-4 w-4" aria-hidden />
            <div className="leading-tight">
              <p className="text-sm font-medium">Gold</p>
              <p className="text-[10px] tabular-nums opacity-80">1.5× active</p>
            </div>
          </div>
        </header>

        <section className="reveal-section reveal-d-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SnapshotMetric
            icon={<Trophy className="h-4 w-4" strokeWidth={1.75} />}
            label="Interval points"
            tip="Points earned this epoch. Reset when the epoch ends."
            value={
              <span className="text-base font-medium tabular-nums text-[var(--text)]">4,820</span>
            }
            hint="+240 this week"
          />
          <SnapshotMetric
            icon={<TrendingUp className="h-4 w-4" strokeWidth={1.75} />}
            label="Fee rebate"
            tip="USDC saved on borrowing fees at your current tier."
            value={
              <span className="text-base font-medium tabular-nums text-[var(--green)]">
                12.40 USDC
              </span>
            }
            hint="Epoch total"
          />
          <SnapshotMetric
            icon={<Users className="h-4 w-4" strokeWidth={1.75} />}
            label="Referrals"
            tip="Friends who joined with your link and funded their account."
            value={<span className="text-base font-medium tabular-nums text-[var(--text)]">3</span>}
            hint="+500 pts each"
          />
          <SnapshotMetric
            icon={<Gem className="h-4 w-4" strokeWidth={1.75} />}
            label="Rank"
            tip="Your position on the epoch leaderboard."
            value={
              <span className="text-base font-medium tabular-nums text-[var(--text)]">#47</span>
            }
            hint="Top 6% of 820"
          />
        </section>

        {/* Progress to next tier */}
        <section className="reveal-section reveal-d-3">
          <Card className={surfacePremium}>
            <CardContent className="space-y-3 p-5">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-[var(--text)]">Progress to Platinum</p>
                <span className="text-xs tabular-nums text-[var(--text-muted)]">
                  4,820 / 10,000
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--surface)]">
                <div className="h-full w-[48%] rounded-full bg-[var(--gold)]" />
              </div>
              <p className="text-xs text-[var(--text-faint)]">
                5,180 points to go · about 3 weeks at your current pace.
              </p>
            </CardContent>
          </Card>
        </section>

        {/* Tiers */}
        <section className="reveal-section reveal-d-4 space-y-3">
          <h2 className="px-1 text-sm font-medium text-[var(--text)]">Tiers</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {TIERS.map((tier) => (
              <Card
                key={tier.name}
                className={
                  tier.active
                    ? `${surfacePremium} border-[color-mix(in_srgb,var(--gold)_50%,var(--line))]`
                    : surfacePremium
                }
              >
                <CardContent className="space-y-3 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--text)]">
                      {tier.active ? (
                        <Gem className="h-3.5 w-3.5 text-[var(--gold)]" aria-hidden />
                      ) : null}
                      {tier.name}
                    </span>
                    {tier.active ? (
                      <span className="rounded-full bg-[color-mix(in_srgb,var(--gold-bg)_60%,var(--surface))] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--gold-text)]">
                        You
                      </span>
                    ) : null}
                  </div>
                  <p className="text-[11px] tabular-nums text-[var(--text-faint)]">{tier.range}</p>
                  <ul className="space-y-1.5 text-[13px] text-[var(--text-muted)]">
                    {tier.perks.map((perk) => (
                      <li key={perk} className="flex items-start gap-1.5">
                        <span className="mt-0.5 text-[var(--green)]">✓</span>
                        {perk}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* Ways to earn */}
        <section className="reveal-section reveal-d-5 grid gap-3 sm:grid-cols-3">
          {EARN_WAYS.map((w) => {
            const Icon = w.icon;
            return (
              <Card key={w.label} className={surfacePremium}>
                <CardContent className="flex items-start gap-3 p-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] text-[var(--text-faint)] ring-1 ring-[color-mix(in_srgb,var(--text)_6%,transparent)]">
                    <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text)]">{w.label}</p>
                    <p className="text-[13px] text-[var(--text-muted)]">{w.detail}</p>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </section>

        {/* Links */}
        <section className="reveal-section reveal-d-6 grid gap-3 sm:grid-cols-2">
          <RewardsLink
            href="/rewards/referrals"
            icon={<Users className="h-4 w-4" strokeWidth={1.75} />}
            title="Referrals"
            detail="Share your link and climb the leaderboard"
          />
          <RewardsLink
            href="/rewards/history"
            icon={<History className="h-4 w-4" strokeWidth={1.75} />}
            title="Points history"
            detail="Every point you've earned this epoch"
          />
        </section>
      </div>
    </TooltipProvider>
  );
}

function RewardsLink({
  href,
  icon,
  title,
  detail,
}: {
  href: string;
  icon: React.ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <Link
      href={href}
      className={`flex items-center justify-between gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--text)_7%,transparent)] bg-[var(--bg-elevated)] p-4 transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_55%,transparent)]`}
    >
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] text-[var(--text-faint)] ring-1 ring-[color-mix(in_srgb,var(--text)_6%,transparent)]">
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-[var(--text)]">{title}</p>
          <p className="text-[13px] text-[var(--text-muted)]">{detail}</p>
        </div>
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-faint)]" aria-hidden />
    </Link>
  );
}
