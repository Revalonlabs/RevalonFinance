'use client';

import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { Landmark } from 'lucide-react';
import { useLenderPositionModel, usePoolModel } from '@/hooks/useLoanModel';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { InfoTip } from '@/components/layout/InfoTip';
import { PageChrome } from '@/components/layout/PageChrome';
import { TooltipProvider } from '@/components/ui/tooltip';
import { surfacePremium } from '@/lib/chrome';
import { poolZoneLabel } from '@/lib/pool-footnotes';
import { settlementDisplaySymbol } from '@/lib/wallet-stablecoins';
import { DepositWithdrawCard } from './DepositWithdrawCard';

const OVERVIEW_TIP = 'Deposit cash to earn interest. Yield grows on its own — no claiming.';

const EARN_COPY = {
  about: 'Deposit into the pool and earn interest. Pull out anytime.',
} as const;

export default function EarnView() {
  const wallet = useWalletAddress();
  const stats = usePoolModel();
  const position = useLenderPositionModel(wallet);
  const settlementSymbol = settlementDisplaySymbol();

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
          description="Earn interest on idle cash."
          aboutLabel="How earning works"
          aboutContent={EARN_COPY.about}
          actions={
            <>
              {hasPosition ? (
                <Button variant="secondary" size="sm" className="rounded-full px-4" asChild>
                  <Link href="/earn/positions">My deposit</Link>
                </Button>
              ) : null}
              <Button size="sm" className="rounded-full px-4" asChild>
                <Link href="/faucet">Get test {settlementSymbol}</Link>
              </Button>
            </>
          }
        />

        <section className="reveal-section reveal-d-2">
          <Card className={surfacePremium}>
            <CardContent className="space-y-5 p-6">
              <p className="flex items-center gap-1 text-sm text-[var(--text-muted)]">
                Overview
                <InfoTip label="Overview" content={OVERVIEW_TIP} />
              </p>

              <div className="grid gap-6 sm:grid-cols-2">
                <OverviewCell label="Rate" note="APY">
                  <span className="text-[clamp(1.25rem,2.5vw,1.75rem)] font-medium tabular-nums text-[var(--green)]">
                    {stats.data?.apyPct ?? '0.00%'}
                  </span>
                </OverviewCell>

                <OverviewCell
                  label="Your deposit"
                  note={
                    hasPosition && position.data ? (
                      !position.data.indexerSynced ? (
                        'Syncing…'
                      ) : position.data.yieldEarned.isPositive() ? (
                        <span className="text-[var(--green)]">
                          +
                          <Money
                            variant="stat"
                            accent
                            atomic={position.data.yieldEarned.toAtomic()}
                            symbol={settlementSymbol}
                            className="inline"
                          />
                        </span>
                      ) : (
                        'Earning'
                      )
                    ) : (
                      'Nothing deposited yet'
                    )
                  }
                >
                  {hasPosition && position.data ? (
                    <Money
                      variant="display"
                      atomic={position.data.currentValue.toAtomic()}
                      symbol={settlementSymbol}
                    />
                  ) : (
                    <span className="text-[clamp(1.25rem,2.5vw,1.75rem)] font-medium tabular-nums text-[var(--text-muted)]">
                      —
                    </span>
                  )}
                </OverviewCell>
              </div>

              {stats.data ? (
                <p className="text-xs text-[var(--text-faint)]">
                  Pool total{' '}
                  <Money
                    variant="stat"
                    atomic={stats.data.totalDeposits.toAtomic()}
                    symbol={settlementSymbol}
                    className="inline text-xs"
                  />
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
                <Button
                  size="lg"
                  className="rounded-full"
                  onClick={() =>
                    document.getElementById('deposit')?.scrollIntoView({ behavior: 'smooth' })
                  }
                >
                  Deposit
                </Button>
                {hasPosition ? (
                  <Button variant="secondary" size="lg" className="rounded-full" asChild>
                    <Link href="/earn/positions">Withdraw</Link>
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>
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
          <CollapsibleTrigger className="border-b border-[var(--line)] px-4 py-4 transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)] sm:px-5">
            <span className="text-base font-medium text-[var(--text)]">Pool details</span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="grid gap-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
              <PoolGlance label="In use" value={stats.data?.utilisationPct ?? '0.00%'} />
              <PoolGlance
                label="Lent out"
                value={
                  <Money
                    variant="stat"
                    atomic={stats.data?.deployedCapital.toAtomic()}
                    symbol={settlementSymbol}
                  />
                }
              />
              <PoolGlance
                label="Reserve"
                value={
                  <Money
                    variant="stat"
                    atomic={stats.data?.reserveFund.toAtomic()}
                    symbol={settlementSymbol}
                    decimals={2}
                  />
                }
              />
              <PoolGlance
                label="rlUSDC rate"
                value={
                  <span className="text-base font-medium font-mono text-[var(--text)]">
                    {stats.data?.dto.exchangeRate ?? '1.000000'}
                  </span>
                }
              />
              <PoolGlance
                label="Status"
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
                <PoolGlance
                  label="Your rlUSDC"
                  value={
                    <Money
                      variant="stat"
                      atomic={position.data.rlUsdcBalance.toAtomic()}
                      symbol="rlUSDC"
                    />
                  }
                />
              ) : null}
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </TooltipProvider>
  );
}

function OverviewCell({
  label,
  children,
  note,
}: {
  label: string;
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-sm text-[var(--text-muted)]">{label}</p>
      <div className="tabular-nums">{children}</div>
      {note ? <p className="text-xs text-[var(--text-faint)]">{note}</p> : null}
    </div>
  );
}

function PoolGlance({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
        {label}
      </p>
      <div className="tabular-nums">{value}</div>
    </div>
  );
}
