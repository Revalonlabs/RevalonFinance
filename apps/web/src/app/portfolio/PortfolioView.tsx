'use client';

import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { Calendar, ChevronDown, HandCoins, Landmark, LayoutGrid, Lock } from 'lucide-react';
import { usePrivy } from '@privy-io/react-auth';
import { usePortfolio } from '@/hooks/usePortfolio';
import { usePoolStats } from '@/hooks/usePool';
import { useLenderPositionModel } from '@/hooks/useLoanModel';
import { useWalletAddress } from '@/hooks/useWallet';
import { useAccountDisplayLabel } from '@/hooks/useAccountDisplayLabel';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';
import { useLoans } from '@/hooks/useLoans';
import { useFaucetStatus } from '@/hooks/useFaucet';
import { useMounted } from '@/hooks/useMounted';
import { Money } from '@/components/Money';
import { FaucetBorrowPrompt } from '@/components/FaucetBorrowPrompt';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { InfoTip } from '@/components/layout/InfoTip';
import { ChainBadge } from '@/components/layout/ChainBadge';
import { TooltipProvider } from '@/components/ui/tooltip';
import { surfacePremium } from '@/lib/chrome';
import { timeOfDayGreeting } from '@/lib/time-greeting';
import { PendingOpenBanner } from '@/components/PendingOpenBanner';
import {
  aggregateActiveLoans,
  aggregateVaultCollateral,
  sumAtomic,
  totalPositionValueAtomic,
} from '@/lib/portfolio-dashboard';
import { clearFaucetJourneyPending, isFaucetJourneyPending } from '@/lib/faucet-journey';

const PORTFOLIO_COPY = {
  about:
    'Your home base: how much USDC you can borrow against prediction-market positions, what is locked as loan collateral, and any open loans.',
  available:
    'USDC you can borrow right now against floor pairs in your wallet. Goes to zero while collateral is locked for an active loan.',
  locked:
    'Floor pairs held in RelayVault while a loan is open, or in your wallet ready to borrow against.',
  debt: 'Principal plus fees still owed on open loans. Repay to unlock collateral and borrow again.',
  pool: 'RelayLendingPool stats — where lenders deposit USDC. APY comes from borrower origination fees.',
  positions:
    'YES/NO shares per market. Floor pairs are the minimum of YES and NO — that is what we lend against.',
  breakdown:
    'Floor is mergeable YES+NO pairs. Risk is the leftover side at market price. Unsupported markets cannot be used as collateral.',
} as const;

export default function PortfolioView() {
  const { ready, authenticated, login } = usePrivy();
  const wallet = useWalletAddress();
  const { primary: displayGreetingName } = useAccountDisplayLabel();
  const profile = useUserProfile();
  const hasToken = useHasUsableAccessToken();

  const portfolio = usePortfolio(wallet);
  const faucetStatus = useFaucetStatus(wallet);
  const lender = useLenderPositionModel(wallet);
  const stats = usePoolStats();
  const loans = useLoans(wallet);
  const mounted = useMounted();
  const [faucetPromptDismissed, setFaucetPromptDismissed] = useState(false);

  const hasLenderPosition = !!lender.data && lender.data.rlUsdcBalance.isPositive();
  const hasPositions = (portfolio.data?.legs.length ?? 0) > 0;
  const hasStablecoins =
    BigInt(faucetStatus.data?.balancePusdAtomic ?? '0') > 0n ||
    BigInt(faucetStatus.data?.balanceUsdcAtomic ?? '0') > 0n;

  const loanRows = useMemo(() => loans.data?.loans ?? [], [loans.data?.loans]);
  const pendingOpens = useMemo(() => loans.data?.pendingOpens ?? [], [loans.data?.pendingOpens]);
  const borrowerActivity = loanRows.length > 0 || pendingOpens.length > 0;
  const loansResolved = !hasToken || !wallet || loans.isFetched || loans.isError;
  const showOnboarding = loansResolved && !hasPositions && !hasLenderPosition && !borrowerActivity;

  const activeLoans = useMemo(
    () => loanRows.filter((l) => l.state === 'active').slice(0, 6),
    [loanRows],
  );
  const firstActiveLoanId = activeLoans[0]?.loanId;

  const loanTotals = useMemo(() => aggregateActiveLoans(loanRows), [loanRows]);
  const vaultCollateral = useMemo(() => aggregateVaultCollateral(loanRows), [loanRows]);
  const hasActiveLoan = loanTotals.count > 0;
  const hasVaultCollateral =
    BigInt(vaultCollateral.floorAtomic) > 0n || BigInt(vaultCollateral.riskAtomic) > 0n;

  const walletBorrowable = portfolio.data?.breakdown.borrowableNowAtomic ?? '0';
  const walletFloor = portfolio.data?.breakdown.floorAtomic ?? '0';
  const walletRisk = portfolio.data?.breakdown.riskAtomic ?? '0';

  const lockedFloorDisplay = hasVaultCollateral ? vaultCollateral.floorAtomic : walletFloor;
  const totalEconomicAtomic = totalPositionValueAtomic(walletFloor, walletRisk, vaultCollateral);

  const vaultLegRows = useMemo(
    () =>
      loanRows
        .filter((l) => l.state === 'active' || l.state === 'liquidation_planned')
        .flatMap((l) =>
          (l.collateral ?? []).map((leg) => ({
            ...leg,
            loanId: l.loanId,
          })),
        ),
    [loanRows],
  );

  if (authenticated && wallet && !portfolio.data && portfolio.isPending) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card className={surfacePremium}>
          <CardContent className="p-16 text-center">
            <p className="text-sm text-[var(--text-muted)]">Loading portfolio…</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (authenticated && !wallet) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card className={surfacePremium}>
          <CardContent className="p-16 text-center">
            <p className="text-sm text-[var(--text-muted)]">Connecting wallet…</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="mx-auto max-w-3xl">
        <Card className={surfacePremium}>
          <CardHeader className="space-y-3 pb-2">
            <p className="eyebrow">Connect</p>
            <CardTitle className="text-3xl font-semibold tracking-tight md:text-4xl">
              Floor-aware lending for serious traders.
            </CardTitle>
            <p className="max-w-xl text-[15px] leading-relaxed text-[var(--text-muted)]">
              Connect your wallet to open the capital dashboard. ZeroDev smart wallets supported.
            </p>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-3 pt-2">
            <Button onClick={() => login()} disabled={!ready} className="rounded-full px-6">
              Connect wallet
            </Button>
            <Link
              href="/earn"
              className="text-sm text-[var(--text-faint)] underline-offset-4 hover:text-[var(--text)] hover:underline"
            >
              Explore lender product →
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (showOnboarding) {
    const step1Done = hasStablecoins;
    const step2Done = hasPositions;
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <Card className={surfacePremium}>
          <CardHeader className="space-y-2 pb-2">
            <p className="eyebrow">Onboarding</p>
            <CardTitle className="text-2xl font-semibold tracking-tight md:text-3xl">
              {step1Done && !step2Done
                ? 'Stablecoins claimed — mint mock positions next.'
                : 'Your wallet is connected. Let\u2019s unlock borrow capacity.'}
            </CardTitle>
            <p className="text-[15px] text-[var(--text-muted)]">
              {step1Done && !step2Done
                ? 'pUSD and USDC do not appear as portfolio legs. On the faucet, mint YES/NO for at least one allowlisted market, then refresh portfolio here.'
                : 'One-time flow: Faucet stablecoins → mint CTF positions → load portfolio → borrow.'}
            </p>
          </CardHeader>
          <CardContent className="grid gap-3 pt-2 md:grid-cols-3">
            <Link href="/faucet">
              <Button
                className="h-11 w-full rounded-full"
                variant={step1Done ? 'secondary' : 'default'}
              >
                {step1Done ? '1. Stablecoins ✓' : '1. Get test stablecoins'}
              </Button>
            </Link>
            <Link href={step1Done ? '/faucet#step-2' : '/faucet'}>
              <Button
                className="h-11 w-full rounded-full"
                variant={step2Done ? 'secondary' : step1Done ? 'default' : 'secondary'}
              >
                {step2Done ? '2. Positions ✓' : '2. Mint mock positions'}
              </Button>
            </Link>
            <Button
              variant="ghost"
              className="h-11 w-full rounded-full"
              disabled={!wallet || portfolio.isFetching}
              onClick={() => wallet && void portfolio.refetch()}
            >
              {portfolio.isFetching ? 'Refreshing…' : '3. Refresh portfolio'}
            </Button>
          </CardContent>
          {step2Done ? (
            <CardContent className="pt-0">
              <Link href="/borrow">
                <Button variant="ghost" className="h-11 w-full rounded-full">
                  Request signed quote →
                </Button>
              </Link>
            </CardContent>
          ) : null}
        </Card>
      </div>
    );
  }

  const spotApyPct = ((stats.data?.apyBps ?? 0) / 100).toFixed(2);
  const utilPct = ((stats.data?.utilisationBps ?? 0) / 100).toFixed(1);
  const showBackgroundSync = portfolio.isFetching && !portfolio.isPending;
  const showProfilePrompt =
    authenticated &&
    !!wallet &&
    hasToken &&
    profile.isSuccess &&
    !profile.data?.displayName?.trim();
  const canBorrowNow = BigInt(walletBorrowable || '0') > 0n;
  const showFaucetPrompt =
    mounted && !faucetPromptDismissed && isFaucetJourneyPending() && canBorrowNow;
  const dismissFaucetPrompt = () => {
    setFaucetPromptDismissed(true);
    clearFaucetJourneyPending();
  };
  const positionCount =
    (portfolio.data?.legs.length ?? 0) + (hasVaultCollateral ? vaultCollateral.marketCount : 0);

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-8 pb-20">
        {showProfilePrompt ? (
          <aside
            className="reveal-section reveal-d-0 flex flex-col gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--blue)_35%,var(--line))] bg-[color-mix(in_srgb,var(--blue)_6%,var(--surface))] p-4 sm:flex-row sm:items-center sm:justify-between"
            role="status"
          >
            <div className="min-w-0 space-y-1">
              <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                Profile
              </p>
              <p className="text-sm text-[var(--text-muted)]">
                Add a display name once — we&apos;ll greet you by name across the app.
              </p>
            </div>
            <Link
              href="/settings#profile"
              className="inline-flex shrink-0 items-center justify-center rounded-full bg-[var(--text)] px-5 py-2.5 text-sm font-medium text-[var(--bg)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--blue)]"
            >
              Set display name
            </Link>
          </aside>
        ) : null}

        {showFaucetPrompt && canBorrowNow ? (
          <section className="reveal-section reveal-d-0">
            <FaucetBorrowPrompt variant="navigate" onDismiss={dismissFaucetPrompt} />
          </section>
        ) : null}

        <header className="reveal-section reveal-d-1 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1.5">
              <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
                {timeOfDayGreeting()}, {displayGreetingName}
                <InfoTip label="About portfolio" content={PORTFOLIO_COPY.about} />
              </h1>
              <p className="max-w-xl text-sm text-[var(--text-muted)]">
                What you can borrow, what&apos;s locked, and open loans — at a glance.
              </p>
              <ChainBadge />
            </div>
            {showBackgroundSync ? (
              <p
                className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--text-faint)]"
                aria-live="polite"
              >
                <span className="relative flex h-1.5 w-1.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--text-faint)] opacity-40" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[var(--text-faint)]" />
                </span>
                Updating
              </p>
            ) : null}
          </div>
        </header>

        <section className="reveal-section reveal-d-2">
          <Card className={surfacePremium}>
            <CardContent className="flex flex-col gap-5 p-6 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="flex items-center gap-1 text-sm text-[var(--text-muted)]">
                  {hasActiveLoan && !canBorrowNow ? 'Borrowing paused' : 'Available to borrow'}
                  <InfoTip label="Available to borrow" content={PORTFOLIO_COPY.available} />
                </p>
                <Money variant="display" atomic={walletBorrowable} />
                {hasActiveLoan && !canBorrowNow ? (
                  <p className="text-xs text-[var(--text-faint)]">
                    Collateral is locked — repay to borrow again.
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {canBorrowNow ? (
                  <Button className="rounded-full px-6" asChild>
                    <Link href="/borrow">Borrow USDC</Link>
                  </Button>
                ) : hasActiveLoan && firstActiveLoanId ? (
                  <Button className="rounded-full px-6" asChild>
                    <Link href={`/loans/${firstActiveLoanId}`}>Repay loan</Link>
                  </Button>
                ) : (
                  <Button variant="secondary" className="rounded-full px-6" asChild>
                    <Link href="/earn">Deposit to earn</Link>
                  </Button>
                )}
                {hasActiveLoan ? (
                  <Button variant="secondary" className="rounded-full px-6" asChild>
                    <Link href="/loans">All loans</Link>
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </section>

        <section className="reveal-section reveal-d-2 grid gap-3 sm:grid-cols-3">
          <SnapshotMetric
            icon={<Lock className="h-4 w-4" strokeWidth={1.75} />}
            label="Locked as collateral"
            tip={PORTFOLIO_COPY.locked}
            value={<Money variant="stat" atomic={lockedFloorDisplay} />}
            hint={
              hasVaultCollateral
                ? `${vaultCollateral.marketCount} market${vaultCollateral.marketCount === 1 ? '' : 's'} in vault`
                : positionCount > 0
                  ? `${positionCount} market${positionCount === 1 ? '' : 's'}`
                  : undefined
            }
          />
          <SnapshotMetric
            icon={<Calendar className="h-4 w-4" strokeWidth={1.75} />}
            label="You owe"
            tip={PORTFOLIO_COPY.debt}
            value={
              hasActiveLoan ? (
                <Money variant="stat" atomic={loanTotals.outstandingAtomic} />
              ) : (
                <span className="text-base font-medium text-[var(--text-muted)]">No loans</span>
              )
            }
            hint={
              hasActiveLoan
                ? `${loanTotals.count} active · due ${new Date(activeLoans[0]!.maturityTs * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                : undefined
            }
          />
          <SnapshotMetric
            icon={<HandCoins className="h-4 w-4" strokeWidth={1.75} />}
            label="Lending earnings"
            tip="Yield from USDC deposited in RelayLendingPool — accrues via rlUSDC exchange rate."
            value={
              hasLenderPosition ? (
                !lender.data!.indexerSynced ? (
                  <span className="text-base font-medium text-[var(--text-muted)]">Syncing…</span>
                ) : (
                  <Money variant="stat" atomic={lender.data!.yieldEarned.toAtomic()} />
                )
              ) : (
                <span className="text-base font-medium text-[var(--text-muted)]">—</span>
              )
            }
            hint={hasLenderPosition ? `${spotApyPct}% pool APY` : 'Deposit on Earn'}
          />
        </section>

        <section className="reveal-section reveal-d-3 grid gap-4 lg:grid-cols-2">
          <Card className={surfacePremium}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[var(--line)] py-4">
              <CardTitle className="flex items-center gap-2 text-base font-medium">
                Open loans
                <InfoTip
                  label="Open loans"
                  content="USDC borrowed against your collateral. Tap a row to view details or repay."
                />
              </CardTitle>
              {activeLoans.length > 0 || pendingOpens.length > 0 ? (
                <Badge
                  variant="default"
                  className="rounded-full border-[var(--line)] bg-[var(--surface)] font-normal normal-case tracking-normal"
                >
                  {activeLoans.length > 0 ? `${activeLoans.length} open` : null}
                  {pendingOpens.length > 0
                    ? `${activeLoans.length > 0 ? ' · ' : ''}${pendingOpens.length} confirming`
                    : null}
                </Badge>
              ) : null}
            </CardHeader>
            <CardContent className="px-5 pb-5 pt-4">
              <PendingOpenBanner items={pendingOpens} />
              {activeLoans.length === 0 && pendingOpens.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-5 py-10 text-center text-sm text-[var(--text-muted)]">
                  No open loans.{' '}
                  {canBorrowNow ? (
                    <Link
                      href="/borrow"
                      className="text-[var(--text)] underline-offset-4 hover:underline"
                    >
                      Borrow against your positions →
                    </Link>
                  ) : (
                    'Mint positions on the faucet to get started.'
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)]">
                  {activeLoans.map((loan) => (
                    <li key={loan.loanId}>
                      <Link
                        href={`/loans/${loan.loanId}`}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_65%,transparent)]"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[var(--text)]">Loan</p>
                          <p className="text-xs text-[var(--text-faint)]">
                            Due{' '}
                            {new Date(loan.maturityTs * 1000).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </p>
                        </div>
                        <Money variant="stat" atomic={loan.principalAtomic} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card className={surfacePremium}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[var(--line)] py-4">
              <CardTitle className="flex items-center gap-2 text-base font-medium">
                <Landmark className="h-4 w-4 text-[var(--text-faint)]" aria-hidden />
                Pool
                <InfoTip label="Lending pool" content={PORTFOLIO_COPY.pool} />
              </CardTitle>
              <Button variant="ghost" size="sm" className="h-8 rounded-full px-3 text-xs" asChild>
                <Link href="/earn">Earn →</Link>
              </Button>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-4 px-5 pb-5 pt-4">
              <InlineGlance
                label="Total deposits"
                value={<Money variant="stat" atomic={stats.data?.totalDepositsAtomic} />}
              />
              <InlineGlance
                label="Utilisation"
                tip="Share of lender capital currently deployed to borrowers."
                value={
                  <span className="text-base font-medium tabular-nums text-[var(--green)]">
                    {utilPct}%
                  </span>
                }
              />
              <InlineGlance
                label="Lender APY"
                tip="Current tier rate from RelayLendingPool — rises as utilisation increases."
                value={
                  <span className="text-base font-medium tabular-nums text-[var(--green)]">
                    {spotApyPct}%
                  </span>
                }
              />
              <InlineGlance
                label="Your markets"
                tip="Combined floor + risk value across wallet and vault."
                value={
                  <Money
                    variant="stat"
                    atomic={hasActiveLoan ? totalEconomicAtomic : walletBorrowable}
                  />
                }
              />
            </CardContent>
          </Card>
        </section>

        <section className="reveal-section reveal-d-4 flex flex-wrap items-center gap-2">
          <Button size="sm" className="rounded-full px-5" asChild>
            <Link href="/borrow">Borrow</Link>
          </Button>
          <Button variant="secondary" size="sm" className="rounded-full px-5" asChild>
            <Link href="/earn">Earn</Link>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full px-4 text-[var(--text-muted)]"
            asChild
          >
            <Link href="/faucet">Faucet</Link>
          </Button>
          <span className="hidden text-[var(--text-faint)] sm:inline">·</span>
          <Button
            variant="ghost"
            size="sm"
            className="rounded-full px-4 text-[var(--text-muted)]"
            asChild
          >
            <Link href="/kalshi">Kalshi</Link>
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

        {hasLenderPosition ? (
          <Card className={`reveal-section reveal-d-5 ${surfacePremium}`}>
            <CardHeader className="flex flex-row items-center justify-between border-b border-[var(--line)] py-4">
              <CardTitle className="flex items-center gap-2 text-base font-medium">
                Your lending deposit
                <InfoTip
                  label="Lending deposit"
                  content="USDC in RelayLendingPool. You hold rlUSDC; yield accrues through the exchange rate."
                />
              </CardTitle>
              <Button variant="secondary" size="sm" className="rounded-full px-4" asChild>
                <Link href="/earn/positions">Manage</Link>
              </Button>
            </CardHeader>
            <CardContent className="grid gap-5 px-5 py-5 sm:grid-cols-3">
              <InlineGlance
                label="Current value"
                value={
                  <Money variant="stat" accent atomic={lender.data!.currentValue.toAtomic()} />
                }
              />
              <InlineGlance
                label="Yield earned"
                value={
                  !lender.data!.indexerSynced ? (
                    <span className="text-base font-medium text-[var(--text-muted)]">—</span>
                  ) : (
                    <Money variant="stat" atomic={lender.data!.yieldEarned.toAtomic()} />
                  )
                }
              />
              <InlineGlance
                label="rlUSDC balance"
                value={
                  <Money
                    variant="stat"
                    atomic={lender.data!.rlUsdcBalance.toAtomic()}
                    symbol="rlUSDC"
                  />
                }
              />
            </CardContent>
          </Card>
        ) : null}

        <Collapsible
          defaultOpen={false}
          className={`reveal-section reveal-d-6 ${surfacePremium} overflow-hidden rounded-2xl`}
        >
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)]">
            <span className="flex items-center gap-2 text-base font-medium text-[var(--text)]">
              <LayoutGrid className="h-4 w-4 text-[var(--text-faint)]" aria-hidden />
              Markets & collateral
              <InfoTip label="Markets" content={PORTFOLIO_COPY.positions} />
              <Badge
                variant="default"
                className="ml-1 rounded-full border-[var(--line)] bg-[var(--surface)] font-normal normal-case tracking-normal"
              >
                {portfolio.data?.legs.length ?? 0} wallet
                {vaultLegRows.length > 0 ? ` · ${vaultLegRows.length} vault` : ''}
              </Badge>
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-faint)] transition-transform [[data-state=open]_&]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-[var(--line)] bg-[var(--surface)] text-left text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                    <th className="px-5 py-3">Market</th>
                    <th className="px-5 py-3 text-right">Floor</th>
                    <th className="px-5 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {portfolio.data?.legs.map((leg, i) => (
                    <tr key={leg.conditionId + String(i)} className="border-t border-[var(--line)]">
                      <td className="px-5 py-4">
                        <div className="text-sm font-medium text-[var(--text)]">
                          {leg.marketTitle || 'Untitled market'}
                        </div>
                      </td>
                      <td className="px-5 py-4 text-right">
                        <Money
                          variant="stat"
                          atomic={leg.floorPairsAtomic}
                          symbol=""
                          decimals={2}
                        />
                      </td>
                      <td className="px-5 py-4 text-right">
                        {leg.isAllowlisted ? (
                          <Badge
                            variant="success"
                            className="rounded-full font-normal normal-case tracking-normal"
                          >
                            Ready
                          </Badge>
                        ) : (
                          <Badge
                            variant="warning"
                            className="rounded-full font-normal normal-case tracking-normal"
                          >
                            Unsupported
                          </Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                  {vaultLegRows.map((leg) => (
                    <tr
                      key={`${leg.loanId}-${leg.conditionId}`}
                      className="border-t border-[var(--line)] bg-[color-mix(in_srgb,var(--blue)_4%,transparent)]"
                    >
                      <td className="px-5 py-4">
                        <div className="text-sm font-medium text-[var(--text)]">
                          {leg.marketTitle || 'Loan collateral'}
                        </div>
                        <Link
                          href={`/loans/${leg.loanId}`}
                          className="text-xs text-[var(--blue)] underline-offset-4 hover:underline"
                        >
                          View loan
                        </Link>
                      </td>
                      <td className="px-5 py-4 text-right">
                        <Money
                          variant="stat"
                          atomic={leg.floorPairsAtomic}
                          symbol=""
                          decimals={2}
                        />
                      </td>
                      <td className="px-5 py-4 text-right">
                        <Badge className="rounded-full font-normal normal-case tracking-normal">
                          In vault
                        </Badge>
                      </td>
                    </tr>
                  ))}
                  {portfolio.data &&
                    portfolio.data.legs.length === 0 &&
                    vaultLegRows.length === 0 && (
                      <tr>
                        <td
                          colSpan={3}
                          className="p-10 text-center text-sm text-[var(--text-muted)]"
                        >
                          No positions yet.{' '}
                          <Link
                            href="/faucet"
                            className="text-[var(--text)] underline-offset-4 hover:underline"
                          >
                            Get test positions →
                          </Link>
                        </td>
                      </tr>
                    )}
                </tbody>
              </table>
            </div>
          </CollapsibleContent>
        </Collapsible>

        <Collapsible
          defaultOpen={false}
          className={`reveal-section reveal-d-6 ${surfacePremium} rounded-2xl`}
        >
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)]">
            <span className="flex items-center gap-2 text-sm font-medium text-[var(--text-muted)]">
              Collateral breakdown
              <InfoTip label="Breakdown" content={PORTFOLIO_COPY.breakdown} />
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-faint)] transition-transform [[data-state=open]_&]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="grid gap-3 border-t border-[var(--line)] px-5 pb-5 pt-4 sm:grid-cols-3">
              <InlineGlance
                label="Floor pairs"
                value={
                  <Money
                    variant="stat"
                    atomic={sumAtomic([walletFloor, vaultCollateral.floorAtomic])}
                  />
                }
              />
              <InlineGlance
                label="Risk at mark"
                value={
                  <Money
                    variant="stat"
                    atomic={sumAtomic([walletRisk, vaultCollateral.riskAtomic])}
                  />
                }
              />
              <InlineGlance
                label="Unsupported"
                value={
                  <Money variant="stat" atomic={portfolio.data?.breakdown.unsupportedAtomic} />
                }
              />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </TooltipProvider>
  );
}

function SnapshotMetric({
  icon,
  label,
  tip,
  value,
  hint,
}: {
  icon: ReactNode;
  label: string;
  tip: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-4">
        <div className="flex gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] text-[var(--text-faint)] ring-1 ring-[color-mix(in_srgb,var(--text)_6%,transparent)]">
            {icon}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
              {label}
              <InfoTip label={label} content={tip} />
            </p>
            <div className="tabular-nums">{value}</div>
            {hint ? <p className="text-[11px] text-[var(--text-faint)]">{hint}</p> : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function InlineGlance({ label, tip, value }: { label: string; tip?: string; value: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
        {label}
        {tip ? <InfoTip label={label} content={tip} /> : null}
      </p>
      <div className="tabular-nums">{value}</div>
    </div>
  );
}
