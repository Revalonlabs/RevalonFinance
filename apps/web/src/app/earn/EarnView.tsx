'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Activity, ChevronDown, Landmark, TrendingUp, Wallet } from 'lucide-react';
import { useApyHistory } from '@/hooks/usePool';
import { useLenderPositionModel, usePoolModel } from '@/hooks/useLoanModel';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { InfoTip } from '@/components/layout/InfoTip';
import { InlineGlance } from '@/components/layout/InlineGlance';
import { PageChrome } from '@/components/layout/PageChrome';
import { SnapshotMetric } from '@/components/layout/SnapshotMetric';
import { TooltipProvider } from '@/components/ui/tooltip';
import { surfacePremium } from '@/lib/chrome';
import { poolZoneLabel } from '@/lib/pool-footnotes';
import { DepositWithdrawCard } from './DepositWithdrawCard';

const EARN_COPY = {
  about:
    'Deposit USDC into the lending pool and receive rlUSDC. Yield accrues automatically through the exchange rate — no claiming required.',
  apyCurrent:
    'Current rate paid to lenders. Starts around 6% and rises as more of the pool is lent out.',
  apyTrailing:
    'Average rate over the last 30 days. Until history fills in, matches the current rate.',
  poolSize: 'Total USDC deposited by all lenders in RelayLendingPool.',
  yourBalance: 'Your rlUSDC — redeemable for USDC at the current exchange rate.',
  yourEarnings: 'Profit since you deposited, from the rising rlUSDC exchange rate.',
  utilisation: 'Share of pool capital currently lent to borrowers.',
  reserve: 'Safety buffer held in the pool contract.',
  exchangeRate: 'USDC value of 1 rlUSDC. Rises as yield accrues.',
  zone: 'Pool health tier based on utilisation — affects rates and caps.',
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
      <div className="space-y-8 pb-20">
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
          description="Deposit USDC, earn yield — paid automatically via rlUSDC."
          aboutLabel="How earning works"
          aboutContent={EARN_COPY.about}
          actions={
            <>
              {hasPosition ? (
                <Button variant="secondary" size="sm" className="rounded-full px-4" asChild>
                  <Link href="/earn/positions">My position</Link>
                </Button>
              ) : null}
              <Button size="sm" className="rounded-full px-4" asChild>
                <Link href="/faucet">Get test USDC</Link>
              </Button>
            </>
          }
        />

        <section className="reveal-section reveal-d-2">
          <Card className={surfacePremium}>
            <CardContent className="flex flex-col gap-5 p-6 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="flex items-center gap-1 text-sm text-[var(--text-muted)]">
                  Current lender rate
                  <InfoTip label="Lender APY" content={EARN_COPY.apyCurrent} />
                </p>
                <span className="text-[clamp(1.25rem,2.5vw,1.75rem)] font-medium tabular-nums text-[var(--green)]">
                  {stats.data?.apyPct ?? '0.00%'}
                </span>
                {hasPosition && position.data ? (
                  <p className="text-xs text-[var(--text-faint)]">
                    Your balance{' '}
                    <Money
                      variant="stat"
                      atomic={position.data.currentValue.toAtomic()}
                      className="inline"
                    />
                  </p>
                ) : (
                  <p className="text-xs text-[var(--text-faint)]">
                    Deposit USDC below to start earning.
                  </p>
                )}
              </div>
              <Button className="rounded-full px-6" asChild>
                <a href="#deposit">Deposit USDC</a>
              </Button>
            </CardContent>
          </Card>
        </section>

        <section className="reveal-section reveal-d-2 grid gap-3 sm:grid-cols-3">
          <SnapshotMetric
            icon={<Wallet className="h-4 w-4" strokeWidth={1.75} />}
            label="Pool size"
            tip={EARN_COPY.poolSize}
            value={<Money variant="stat" atomic={stats.data?.totalDeposits.toAtomic()} />}
          />
          <SnapshotMetric
            icon={<TrendingUp className="h-4 w-4" strokeWidth={1.75} />}
            label="Lender APY"
            tip={EARN_COPY.apyCurrent}
            value={
              <span className="text-base font-medium tabular-nums text-[var(--green)]">
                {stats.data?.apyPct ?? '0.00%'}
              </span>
            }
            hint={`30d avg ${stats.data?.trailing30dApyPct ?? '0.00%'}`}
          />
          <SnapshotMetric
            icon={<Activity className="h-4 w-4" strokeWidth={1.75} />}
            label="Your earnings"
            tip={EARN_COPY.yourEarnings}
            value={
              hasPosition && position.data ? (
                !position.data.indexerSynced ? (
                  <span className="text-base font-medium text-[var(--text-muted)]">Syncing…</span>
                ) : (
                  <Money variant="stat" atomic={position.data.yieldEarned.toAtomic()} />
                )
              ) : (
                <span className="text-base font-medium text-[var(--text-muted)]">—</span>
              )
            }
            hint={hasPosition ? 'Accruing via exchange rate' : 'Deposit to earn'}
          />
        </section>

        <section id="deposit" className="reveal-section reveal-d-3 scroll-mt-24">
          <DepositWithdrawCard
            wallet={wallet}
            position={position.data?.dto}
            stats={stats.data?.dto}
          />
        </section>

        <section className="reveal-section reveal-d-4 flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full px-4 text-[var(--text-muted)]"
            asChild
          >
            <Link href="/portfolio">Portfolio</Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full px-4 text-[var(--text-muted)]"
            asChild
          >
            <Link href="/borrow">Borrow</Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full px-4 text-[var(--text-muted)]"
            asChild
          >
            <Link href="/rewards">Rewards</Link>
          </Button>
        </section>

        <Collapsible
          defaultOpen={false}
          className={`reveal-section reveal-d-5 ${surfacePremium} rounded-2xl`}
        >
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)]">
            <span className="flex items-center gap-2 text-base font-medium text-[var(--text)]">
              Pool details
              <InfoTip label="Pool details" content={EARN_COPY.utilisation} />
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-faint)] transition-transform [[data-state=open]_&]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="grid gap-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
              <InlineGlance
                label="Utilisation"
                tip={EARN_COPY.utilisation}
                value={stats.data?.utilisationPct ?? '0.00%'}
              />
              <InlineGlance
                label="Deployed"
                tip="USDC currently lent to borrowers."
                value={<Money variant="stat" atomic={stats.data?.deployedCapital.toAtomic()} />}
              />
              <InlineGlance
                label="Reserve fund"
                tip={EARN_COPY.reserve}
                value={
                  <Money variant="stat" atomic={stats.data?.reserveFund.toAtomic()} decimals={2} />
                }
              />
              <InlineGlance
                label="Exchange rate"
                tip={EARN_COPY.exchangeRate}
                value={
                  <span className="text-base font-medium font-mono text-[var(--text)]">
                    {stats.data?.dto.exchangeRate ?? '1.000000'}
                  </span>
                }
              />
              <InlineGlance
                label="Zone"
                tip={EARN_COPY.zone}
                value={
                  <Badge
                    variant="default"
                    className="rounded-full border-[var(--line)] bg-[var(--surface)] font-normal normal-case tracking-normal"
                  >
                    {stats.data?.zoneLabel ?? poolZoneLabel(stats.data?.zone)}
                  </Badge>
                }
              />
              {hasPosition && position.data ? (
                <>
                  <InlineGlance
                    label="Your rlUSDC"
                    tip={EARN_COPY.yourBalance}
                    value={
                      <Money
                        variant="stat"
                        atomic={position.data.rlUsdcBalance.toAtomic()}
                        symbol="rlUSDC"
                      />
                    }
                  />
                  <InlineGlance
                    label="Current value"
                    tip="USDC value of your rlUSDC at the current rate."
                    value={
                      <Money variant="stat" accent atomic={position.data.currentValue.toAtomic()} />
                    }
                  />
                </>
              ) : null}
            </div>
          </CollapsibleContent>
        </Collapsible>

        <Collapsible
          defaultOpen={false}
          className={`reveal-section reveal-d-6 ${surfacePremium} rounded-2xl`}
        >
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)]">
            <span className="flex items-center gap-2 text-sm font-medium text-[var(--text-muted)]">
              Rate history · 30 days
              <InfoTip label="Rate history" content={EARN_COPY.apyTrailing} />
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-faint)] transition-transform [[data-state=open]_&]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CardContent className="px-5 pb-5 pt-2">
              <ApyChart points={apy.data?.points || []} />
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </TooltipProvider>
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
