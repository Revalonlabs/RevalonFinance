'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Activity,
  CircleHelp,
  Gauge,
  Landmark,
  LineChart,
  PiggyBank,
  RefreshCw,
  Sparkles,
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
import { surfacePremium } from '@/lib/chrome';
import { configuredChainLabel } from '@/lib/network';
import { poolZoneLabel } from '@/lib/pool-footnotes';
import { DepositWithdrawCard } from './DepositWithdrawCard';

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
    <div className="space-y-10 pb-20">
      <section className="reveal-section reveal-d-1 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 max-w-2xl space-y-3">
          <p className="eyebrow">{configuredChainLabel()}</p>
          <h1 className="flex flex-wrap items-center gap-3 text-4xl font-semibold tracking-tight text-[var(--text)] md:text-5xl">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
              <Landmark className="h-6 w-6" strokeWidth={1.75} aria-hidden />
            </span>
            Earn yield
          </h1>
          <p className="text-[15px] leading-relaxed text-[var(--text-muted)]">
            Deposit USDC into{' '}
            <span className="font-mono text-[13px] text-[var(--text)]">RelayLendingPool</span> and
            receive <span className="font-mono text-[13px]">rlUSDC</span>. Yield comes from borrower
            origination fees — 60% lenders, 30% treasury, 10% reserve — accreting through the
            exchange rate.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="secondary" className="h-11 rounded-full px-6" asChild>
            <Link href="/earn/positions">My position</Link>
          </Button>
          <Button className="h-11 rounded-full px-6" asChild>
            <Link href="/faucet">Get test pUSD</Link>
          </Button>
        </div>
      </section>

      <section className="reveal-section reveal-d-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
          tooltip="Tiered lender APY model: 6% floor below ~30% utilisation, rising with pool load. Aligns with RelayLendingPool economics."
          value={
            <span className="text-[clamp(1.1rem,2vw,1.5rem)] font-semibold tabular-nums text-[var(--green)]">
              {stats.data?.apyPct ?? '0.00%'}
            </span>
          }
        />
        <MetricTile
          icon={<LineChart className="h-4 w-4" strokeWidth={1.75} />}
          label="Trailing 30d APY"
          tooltip="Average of hourly APY snapshots; until history fills in, matches the current tier rate."
          value={
            <span className="text-[clamp(1.1rem,2vw,1.5rem)] font-semibold tabular-nums text-[var(--green)]">
              {stats.data?.trailing30dApyPct ?? '0.00%'}
            </span>
          }
        />
        <MetricTile
          icon={<Gauge className="h-4 w-4" strokeWidth={1.75} />}
          label="Utilisation"
          tooltip="deployedCapital ÷ totalLenderAssets — same definition as on-chain utilisationBps()."
          value={
            <span className="text-[clamp(1.1rem,2vw,1.5rem)] font-semibold tabular-nums text-[var(--text)]">
              {stats.data?.utilisationPct ?? '0.00%'}
            </span>
          }
          sub={
            <span className="text-[13px] font-medium text-[var(--green)]">
              Pool health:{' '}
              {stats.data?.zoneLabel.toLowerCase() ?? poolZoneLabel(stats.data?.zone).toLowerCase()}
            </span>
          }
        />
        <MetricTile
          icon={<PiggyBank className="h-4 w-4" strokeWidth={1.75} />}
          label="Reserve fund"
          value={<Money variant="display" atomic={stats.data?.reserveFund.toAtomic()} />}
        />
        <MetricTile
          icon={<RefreshCw className="h-4 w-4" strokeWidth={1.75} />}
          label="Exchange rate"
          value={
            <span className="text-[clamp(1.1rem,2vw,1.5rem)] font-semibold tabular-nums text-[var(--text)]">
              {stats.data?.dto.exchangeRate ?? '1.000000'}
            </span>
          }
        />
        <MetricTile
          icon={<Sparkles className="h-4 w-4" strokeWidth={1.75} />}
          label="Zone"
          value={
            <Badge
              variant="default"
              className="rounded-full border-[var(--line)] bg-[var(--surface)] font-mono text-[11px]"
            >
              {stats.data?.zoneLabel ?? poolZoneLabel(stats.data?.zone)}
            </Badge>
          }
        />
      </section>

      <section className="reveal-section reveal-d-3 grid gap-5 lg:grid-cols-2">
        <DepositWithdrawCard
          wallet={wallet}
          position={position.data?.dto}
          stats={stats.data?.dto}
        />

        <Card className={surfacePremium}>
          <CardHeader className="border-b border-[var(--line)] pb-5">
            <CardTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Sparkles className="h-5 w-5 text-[var(--text-muted)]" aria-hidden />
              Your lender position
            </CardTitle>
            {hasPosition && position.data ? (
              <p className="text-sm text-[var(--text-muted)]">
                Exchange rate{' '}
                <span className="font-mono text-[var(--text)]">{position.data.exchangeRate}</span>
              </p>
            ) : (
              <p className="text-sm text-[var(--text-muted)]">
                Connect and deposit to see rlUSDC balance and accrued value here.
              </p>
            )}
          </CardHeader>
          <CardContent className="px-6 pb-8 pt-6">
            {hasPosition && position.data ? (
              <div className="grid gap-6 sm:grid-cols-2">
                <div className="space-y-1">
                  <p className="eyebrow">rlUSDC</p>
                  <Money
                    variant="display"
                    atomic={position.data.rlUsdcBalance.toAtomic()}
                    symbol="rlUSDC"
                  />
                </div>
                <div className="space-y-1">
                  <p className="eyebrow">Current value</p>
                  <Money variant="display" accent atomic={position.data.currentValue.toAtomic()} />
                </div>
                <div className="sm:col-span-2">
                  <div className="rounded-2xl border border-[color-mix(in_srgb,var(--gold)_40%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_14%,var(--surface))] px-4 py-3 text-sm text-[var(--gold-text)]">
                    <span className="inline-flex items-center gap-2 font-medium">
                      <Sparkles className="h-4 w-4" aria-hidden />
                      Gold rewards tier
                    </span>
                    <span className="mt-1 block text-[13px] opacity-90">
                      1.5× points on yield this epoch ·{' '}
                      <Link href="/rewards" className="underline underline-offset-4">
                        View rewards
                      </Link>
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] px-6 py-12 text-center text-sm text-[var(--text-muted)]">
                No rlUSDC yet — make a deposit to light this panel up.
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <Card className={`reveal-section reveal-d-4 ${surfacePremium}`}>
        <CardHeader className="flex flex-row items-center justify-between border-b border-[var(--line)] pb-4">
          <CardTitle className="text-lg font-semibold tracking-tight">APY (30 days)</CardTitle>
          <span className="eyebrow">Hourly samples</span>
        </CardHeader>
        <CardContent className="px-6 pb-6 pt-4">
          <ApyChart points={apy.data?.points || []} />
        </CardContent>
      </Card>
    </div>
  );
}

function MetricTile({
  icon,
  label,
  value,
  tooltip,
  sub,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  tooltip?: string;
  sub?: ReactNode;
}) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-5">
        <div className="flex gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            {icon}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="eyebrow inline-flex items-center gap-1 leading-none">
              {label}
              {tooltip ? (
                <span
                  className="cursor-help text-[var(--text-faint)]"
                  title={tooltip}
                  aria-label={tooltip}
                >
                  <CircleHelp className="h-3.5 w-3.5" aria-hidden />
                </span>
              ) : null}
            </p>
            <div className="tabular-nums">{value}</div>
            {sub ? <div>{sub}</div> : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function ApyChart({ points }: { points: { ts: number; apyBps: number }[] }) {
  if (!points.length) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--surface)_40%,transparent)] text-sm text-[var(--text-muted)]">
        Awaiting first hourly snapshot from the keeper.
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
    <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full">
      <defs>
        <linearGradient id="earn-apy-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--green)" stopOpacity="0.35" />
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
