'use client';

import Link from 'next/link';
import { ArrowRight, Gift, Trophy } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

export default function RewardsPage() {
  return (
    <div className="space-y-5">
      <section className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="eyebrow">The Interval · Epoch 01 · Ends Jun 30, 2026</p>
          <h1 className="text-4xl">Your rewards</h1>
          <p className="text-[var(--text-muted)] mt-1">
            Points unlock fee rebates, tier multipliers, and product access.
          </p>
        </div>
        <div className="rounded-xl border border-[#ef9f27] bg-[#faeeda] px-4 py-3">
          <p className="eyebrow text-[#633806]">Current tier</p>
          <p className="text-3xl text-[#412402]">✦ Gold</p>
          <p className="mono text-xs text-[#633806]">1.5× multiplier active</p>
        </div>
      </section>

      <section className="grid md:grid-cols-2 lg:grid-cols-4 gap-3">
        <Metric label="Interval points" value="4,820 pts" sub="+240 this week" />
        <Metric label="Fee rebate earned" value="12.40 USDC" sub="Epoch total" />
        <Metric label="Referrals" value="3 users" sub="+500 pts each" />
        <Metric label="Rank" value="#47 / 820" sub="Top 6%" />
      </section>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-xl">Progress to Platinum</CardTitle>
        </CardHeader>
        <CardContent className="pt-0 space-y-2">
          <div className="h-2 rounded-full bg-[var(--surface)] overflow-hidden">
            <div className="h-full w-[48%] bg-[var(--gold)]" />
          </div>
          <div className="flex justify-between text-sm">
            <span className="mono text-[var(--text-muted)]">4,820 / 10,000 pts</span>
            <span className="text-[var(--text-muted)]">
              Need 5,180 more pts · ~3 weeks at current rate
            </span>
          </div>
        </CardContent>
      </Card>

      <section className="grid md:grid-cols-2 lg:grid-cols-4 gap-3">
        <Tier
          name="Bronze"
          range="0-999 pts"
          perks={['1× points multiplier', 'Standard APY', 'Basic referral link']}
        />
        <Tier
          name="Silver"
          range="1,000-4,999 pts"
          perks={['1.25× multiplier', '10% fee rebate on loans', 'Priority queue for new cohorts']}
        />
        <Tier
          name="Gold"
          range="5,000-9,999 pts"
          perks={['1.5× multiplier', '20% fee rebate on loans', 'Higher borrower cap']}
          active
        />
        <Tier
          name="Platinum"
          range="10,000+ pts"
          perks={['2× multiplier', '30% fee rebate', 'Governance input + private channel']}
        />
      </section>

      <section className="grid lg:grid-cols-2 gap-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-xl inline-flex items-center gap-2">
              <Gift className="h-4 w-4" />
              Retention hooks
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-[var(--text-muted)] space-y-2">
            <p>Daily streak bonuses (7d/14d/30d/60d)</p>
            <p>Epoch urgency with monthly reset leaderboard</p>
            <p>Compounding referral yield for Gold+ users</p>
            <p>Rank anxiety: always show next-rank gap, not #1 gap</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-xl inline-flex items-center gap-2">
              <Trophy className="h-4 w-4" />
              Routes
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <Link href="/rewards/history" className="block">
              <Badge className="w-fit">/rewards/history</Badge>
            </Link>
            <Link href="/rewards/referrals" className="block">
              <Badge className="w-fit">/rewards/referrals</Badge>
            </Link>
            <Link
              href="/rewards/referrals"
              className="mono text-sm text-[var(--text-muted)] hover:text-[var(--text)] inline-flex items-center gap-1"
            >
              Open referral dashboard <ArrowRight className="h-4 w-4" />
            </Link>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="eyebrow">{label}</p>
        <p className="text-3xl">{value}</p>
        <p className="mono text-xs text-[var(--green)]">{sub}</p>
      </CardContent>
    </Card>
  );
}

function Tier({
  name,
  range,
  perks,
  active,
}: {
  name: string;
  range: string;
  perks: string[];
  active?: boolean;
}) {
  return (
    <Card className={active ? 'border-[#ef9f27]' : ''}>
      <CardHeader className={active ? 'bg-[#faeeda]' : ''}>
        <CardTitle className={active ? 'text-[#412402]' : ''}>
          {active ? '✦ ' : ''}
          {name}
        </CardTitle>
        <p className={`mono text-xs ${active ? 'text-[#633806]' : 'text-[var(--text-faint)]'}`}>
          {range}
        </p>
      </CardHeader>
      <CardContent className="pt-4 text-sm text-[var(--text-muted)] space-y-1">
        {perks.map((perk) => (
          <p key={perk}>✓ {perk}</p>
        ))}
      </CardContent>
    </Card>
  );
}
