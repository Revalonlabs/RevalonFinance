'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Activity,
  Landmark,
  LineChart,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { useApyHistory } from '@/hooks/usePool';
import { useLenderPositionModel, usePoolModel } from '@/hooks/useLoanModel';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { InfoTip } from '@/components/layout/InfoTip';
import { PageChrome } from '@/components/layout/PageChrome';
import { TooltipProvider } from '@/components/ui/tooltip';
import { surfacePremium } from '@/lib/chrome';
import { poolZoneLabel } from '@/lib/pool-footnotes';
import { DepositWithdrawCard } from './DepositWithdrawCard';

const EARN_COPY = {
  about:
    'Deposit USDC into RelayLendingPool and receive rlUSDC. Yield accrues via the exchange rate from borrower origination fees.',
  apyCurrent:
    'Tiered lender APY: ~6% floor below ~30% utilisation, rising as the pool loads. Matches RelayLendingPool economics.',
  apyTrailing: 'Average of hourly APY snapshots; until history fills in, matches the current tier rate.',
  utilisation: 'deployedCapital ÷ totalLenderAssets — same as on-chain utilisationBps().',
} as const;

export default function EarnView() {
  const wallet = useWalletAddress();
  const stats = usePoolModel();
  const apy = useApyHistory(30);
  const position = useLenderPositionModel(wallet);

  useEffect(() => {
    track.earnPageViewed();
  }, []);

  const hasPosition = position.data?.rlUsdcBalance.isPositive();

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-6 pb-20">
        <PageChrome
          className="reveal-section reveal-d-1"
          icon={
            <Landmark
              className="h-6 w-6 shrink-0 text-[var(--text-muted)]"
              strokeWidth={1.75}
              aria-hidden
            />
          }
          title="Earn"
          description="Deposit USDC · receive rlUSDC · yield via exchange rate."
          aboutLabel="How earning works"
          aboutContent={EARN_COPY.about}
          actions={
            <>
              <Button variant="secondary" size="sm" className="rounded-full px-4" asChild>
                <Link href="/earn/positions">My position</Link>
              </Button>
              <Button size="sm" className="rounded-full px-4" asChild>
                <Link href="/faucet">Get test USDC</Link>
              </Button>
            </>
          }
        />

        <section className="reveal-section reveal-d-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricTile
            icon={<Wallet className="h-4 w-4" strokeWidth={1.75} />}
            label="Total deposits"
            value={<Money variant="display" atomic={stats.data?.totalDeposits.toAtomic()} />}
          />
          <MetricTile
            icon={<Activity className="h-4 w-4" strokeWidth={1.75} />}
            label="Deployed capital"
            value={<Money variant="display" atomic={stats.data?.deployedCapital.toAtomic()} />}
          />
          <MetricTile
            icon={<TrendingUp className="h-4 w-4" strokeWidth={1.75} />}
            label="APY (current)"
            tip={EARN_COPY.apyCurrent}
            value={
              <span className="text-[clamp(1.05rem,2vw,1.35rem)] font-medium tabular-nums text-[var(--green)]">
                {stats.data?.apyPct ?? '0.00%'}
              </span>
            }
          />
          <MetricTile
            icon={<LineChart className="h-4 w-4" strokeWidth={1.75} />}
            label="Trailing 30d APY"
            tip={EARN_COPY.apyTrailing}
            value={
              <span className="text-[clamp(1.05rem,2vw,1.35rem)] font-medium tabular-nums text-[var(--green)]">
                {stats.data?.trailing30dApyPct ?? '0.00%'}
              </span>
            }
          />
        </section>

        <section className="reveal-section reveal-d-2">
          <Card className={surfacePremium}>
            <CardHeader className="border-b border-[var(--line)] py-3">
              <CardTitle className="flex items-center gap-2 text-sm font-medium text-[var(--text-muted)]">
                Pool details
                <InfoTip
                  label="Utilisation"
                  content={EARN_COPY.utilisation}
                />
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
              <InlineStat
                label="Utilisation"
                value={stats.data?.utilisationPct ?? '0.00%'}
              />
              <InlineStat
                label="Reserve fund"
                value={<Money atomic={stats.data?.reserveFund.toAtomic()} decimals={2} />}
              />
              <InlineStat
                label="Exchange rate"
                value={stats.data?.dto.exchangeRate ?? '1.000000'}
                mono
              />
              <InlineStat
                label="Zone"
                value={
                  <Badge
                    variant="default"
                    className="rounded-full border-[var(--line)] bg-[var(--surface)] font-mono text-[10px] font-normal normal-case tracking-normal"
                  >
                    {stats.data?.zoneLabel ?? poolZoneLabel(stats.data?.zone)}
                  </Badge>
                }
              />
            </CardContent>
          </Card>
        </section>

        <section className="reveal-section reveal-d-3 grid gap-4 lg:grid-cols-2">
          <DepositWithdrawCard
            wallet={wallet}
            position={position.data?.dto}
            stats={stats.data?.dto}
          />

          <Card className={surfacePremium}>
            <CardHeader className="border-b border-[var(--line)] pb-4">
              <CardTitle className="flex items-center gap-2 text-base font-medium">
                Your position
                <InfoTip
                  label="Lender position"
                  content="rlUSDC balance and USDC value after the pool exchange rate. Deposit to populate this panel."
                />
              </CardTitle>
            </CardHeader>
            <CardContent className="px-6 pb-6 pt-5">
              {hasPosition && position.data ? (
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-1">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                      rlUSDC
                    </p>
                    <Money
                      variant="stat"
                      atomic={position.data.rlUsdcBalance.toAtomic()}
                      symbol="rlUSDC"
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                      Current value
                    </p>
                    <Money variant="stat" accent atomic={position.data.currentValue.toAtomic()} />
                  </div>
                  <div className="sm:col-span-2">
                    <div className="rounded-xl border border-[color-mix(in_srgb,var(--gold)_35%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_10%,var(--surface))] px-3 py-2.5 text-xs text-[var(--text-muted)]">
                      <Link href="/rewards" className="font-medium text-[var(--text)] underline-offset-4 hover:underline">
                        Gold rewards tier
                      </Link>
                      <span className="text-[var(--text-faint)]"> · 1.5× points this epoch</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_40%,transparent)] px-5 py-10 text-center text-sm text-[var(--text-muted)]">
                  No rlUSDC yet — deposit USDC to start earning.
                </div>
              )}
            </CardContent>
          </Card>
        </section>

        <Card className={`reveal-section reveal-d-4 ${surfacePremium}`}>
          <CardHeader className="flex flex-row items-center justify-between border-b border-[var(--line)] py-4">
            <CardTitle className="text-base font-medium">APY · 30 days</CardTitle>
            <span className="text-[10px] uppercase tracking-wider text-[var(--text-faint)]">
              Hourly
            </span>
          </CardHeader>
          <CardContent className="px-6 pb-6 pt-4">
            <ApyChart points={apy.data?.points || []} />
          </CardContent>
        </Card>
      </div>
    </TooltipProvider>
  );
}

function MetricTile({
  icon,
  label,
  value,
  tip,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  tip?: string;
}) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-4">
        <div className="flex gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] text-[var(--text-faint)] ring-1 ring-[color-mix(in_srgb,var(--text)_6%,transparent)]">
            {icon}
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
              {label}
              {tip ? <InfoTip label={label} content={tip} /> : null}
            </p>
            <div className="tabular-nums">{value}</div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function InlineStat({
  label,
  value,
  mono,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="space-y-1">
      <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
        {label}
      </p>
      <div
        className={`text-sm font-semibold tabular-nums text-[var(--text)] ${mono ? 'font-mono text-[13px] font-medium' : ''}`}
      >
        {value}
      </div>
    </div>
  );
}

function ApyChart({ points }: { points: { ts: number; apyBps: number }[] }) {
  if (!points.length) {
    return (
      <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_40%,transparent)] text-sm text-[var(--text-muted)]">
        Awaiting first hourly snapshot.
      </div>
    );
  }
  const w = 720;
  const h = 180;
  const xs = points.map((p, i) => (i / Math.max(1, points.length - 1)) * (w - 24) + 12);
  const max = Math.max(...points.map((p) => p.apyBps));
  const min = Math.min(...points.map((p) => p.apyBps));
  const range = Math.max(1, max - min);
  const ys = points.map((p) => h - 16 - ((p.apyBps - min) / range) * (h - 32));
  const path =
    `M ${xs[0]} ${ys[0]} ` +
    xs
      .slice(1)
      .map((x, i) => `L ${x} ${ys[i + 1]}`)
      .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-40 w-full">
      <defs>
        <linearGradient id="earn-apy-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--green)" stopOpacity="0.25" />
          <stop offset="100%" stopColor="var(--green)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d={`${path} L ${xs[xs.length - 1]} ${h - 8} L ${xs[0]} ${h - 8} Z`}
        fill="url(#earn-apy-fill)"
      />
      <path d={path} stroke="var(--green)" strokeWidth="2" fill="none" />
    </svg>
  );
}
