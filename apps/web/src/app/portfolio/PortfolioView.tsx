'use client';

import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { LayoutGrid } from 'lucide-react';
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
import { useWalletStablecoins } from '@/hooks/useWalletStablecoins';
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
} from '@/lib/portfolio-dashboard';
import { clearFaucetJourneyPending, isFaucetJourneyPending } from '@/lib/faucet-journey';

const OVERVIEW_TIP = 'What you owe, cash in your wallet, and any earn deposit.';

const PORTFOLIO_COPY = {
  positions: 'Your YES/NO shares in each market.',
  breakdown: 'Floor = safe pairs we lend against. Risk = the rest.',
} as const;

export default function PortfolioView() {
  const { ready, authenticated, login } = usePrivy();
  const wallet = useWalletAddress();
  const { primary: displayGreetingName } = useAccountDisplayLabel();
  const profile = useUserProfile();
  const hasToken = useHasUsableAccessToken();

  const portfolio = usePortfolio(wallet);
  const faucetStatus = useFaucetStatus(wallet);
  const walletStablecoins = useWalletStablecoins(wallet);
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
              Connect your wallet to open the capital dashboard.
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

  const firstActiveLoan = activeLoans[0];
  const hasPausedBorrowing = hasActiveLoan && !canBorrowNow;
  const settlementSymbol = walletStablecoins.data?.settlementSymbol ?? 'USDC';
  const settlementInWallet = walletStablecoins.data?.settlementAtomic ?? '0';
  const testnetUsdcInWallet = walletStablecoins.data?.testnetUsdcAtomic ?? '0';
  const hasTestnetUsdcInWallet =
    walletStablecoins.data?.hasSeparateTestnetUsdc && BigInt(testnetUsdcInWallet || '0') > 0n;
  const enoughToRepay =
    !!firstActiveLoan &&
    BigInt(settlementInWallet || '0') >= BigInt(firstActiveLoan.outstandingDebtAtomic || '0');
  const walletNote = hasPausedBorrowing
    ? enoughToRepay
      ? 'Ready to repay'
      : `Need more ${settlementSymbol}`
    : undefined;
  const activeLoanDueLabel = firstActiveLoan
    ? new Date(firstActiveLoan.maturityTs * 1000).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : null;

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
            <FaucetBorrowPrompt variant="portfolio" onDismiss={dismissFaucetPrompt} />
          </section>
        ) : null}

        <header className="reveal-section reveal-d-1 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-1.5">
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
                {timeOfDayGreeting()}, {displayGreetingName}
              </h1>
              <p className="max-w-xl text-sm text-[var(--text-muted)]">Your balance summary.</p>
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
            <CardContent className="space-y-5 p-6">
              <p className="flex items-center gap-1 text-sm text-[var(--text-muted)]">
                Overview
                <InfoTip label="Overview" content={OVERVIEW_TIP} />
              </p>

              <div className="grid gap-6 sm:grid-cols-2">
                {hasPausedBorrowing && firstActiveLoan ? (
                  <OverviewCell label="You owe" note={`Due ${activeLoanDueLabel}`}>
                    <Money
                      variant="display"
                      atomic={firstActiveLoan.outstandingDebtAtomic}
                      symbol={settlementSymbol}
                    />
                  </OverviewCell>
                ) : (
                  <OverviewCell
                    label="Can borrow"
                    note={
                      positionCount > 0
                        ? `${positionCount} market${positionCount === 1 ? '' : 's'}`
                        : undefined
                    }
                    footer={
                      positionCount === 0 ? (
                        <Link
                          href="/faucet"
                          className="text-xs text-[var(--text)] underline-offset-4 hover:underline"
                        >
                          Get test positions →
                        </Link>
                      ) : undefined
                    }
                  >
                    <Money variant="display" atomic={walletBorrowable} />
                  </OverviewCell>
                )}

                <OverviewCell
                  label="In wallet"
                  note={
                    walletNote ? (
                      <span
                        className={
                          enoughToRepay && hasPausedBorrowing ? 'text-[var(--green)]' : undefined
                        }
                      >
                        {walletNote}
                      </span>
                    ) : undefined
                  }
                >
                  <Money variant="display" atomic={settlementInWallet} symbol={settlementSymbol} />
                </OverviewCell>
              </div>

              {hasLenderPosition && lender.data ? (
                <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 border-t border-[var(--line)] pt-4 text-sm text-[var(--text-muted)]">
                  <span>Earning</span>
                  <Money
                    variant="stat"
                    accent
                    atomic={lender.data.currentValue.toAtomic()}
                    symbol={settlementSymbol}
                    className="inline"
                  />
                  <span className="text-[var(--text-faint)]">· {spotApyPct}% APY</span>
                  {!lender.data.indexerSynced ? (
                    <span className="text-[var(--text-faint)]">· syncing</span>
                  ) : lender.data.yieldEarned.isPositive() ? (
                    <>
                      <span className="text-[var(--text-faint)]">·</span>
                      <span>+</span>
                      <Money
                        variant="stat"
                        atomic={lender.data.yieldEarned.toAtomic()}
                        symbol={settlementSymbol}
                        className="inline"
                      />
                      <span className="text-[var(--text-faint)]">profit</span>
                    </>
                  ) : null}
                </p>
              ) : null}

              {hasTestnetUsdcInWallet ? (
                <p className="text-xs text-[var(--text-faint)]">
                  Also{' '}
                  <Money
                    variant="stat"
                    atomic={testnetUsdcInWallet}
                    symbol="USDC"
                    className="inline text-xs"
                  />{' '}
                  for Kalshi later — not for loans.
                </p>
              ) : null}

              {hasVaultCollateral ? (
                <p className="text-xs text-[var(--text-faint)]">
                  Locked collateral{' '}
                  <Money variant="stat" atomic={lockedFloorDisplay} className="inline text-xs" /> ·{' '}
                  {vaultCollateral.marketCount} market{vaultCollateral.marketCount === 1 ? '' : 's'}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
                {hasPausedBorrowing && firstActiveLoanId ? (
                  <Button className="rounded-full px-6" asChild>
                    <Link href={`/loans/${firstActiveLoanId}`}>Repay loan</Link>
                  </Button>
                ) : canBorrowNow ? (
                  <Button className="rounded-full px-6" asChild>
                    <Link href="/borrow">Borrow</Link>
                  </Button>
                ) : null}
                {hasLenderPosition ? (
                  <Button variant="secondary" className="rounded-full px-6" asChild>
                    <Link href="/earn/positions">Manage earn</Link>
                  </Button>
                ) : (
                  <Button variant="secondary" className="rounded-full px-6" asChild>
                    <Link href="/earn">Start earning</Link>
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </section>

        <section className="reveal-section reveal-d-3">
          <Card className={surfacePremium}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[var(--line)] py-4">
              <CardTitle className="flex items-center gap-2 text-base font-medium">
                Open loans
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
        </section>

        <section className="reveal-section reveal-d-4 -mx-4 px-4 sm:mx-0 sm:px-0">
          <div className="flex gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <Button size="sm" className="shrink-0 rounded-full px-5" asChild>
              <Link href="/borrow">Borrow</Link>
            </Button>
            <Button variant="secondary" size="sm" className="shrink-0 rounded-full px-5" asChild>
              <Link href="/earn">Earn</Link>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 rounded-full px-4 text-[var(--text-muted)]"
              asChild
            >
              <Link href="/faucet">Faucet</Link>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 rounded-full px-4 text-[var(--text-muted)]"
              asChild
            >
              <Link href="/kalshi">Kalshi</Link>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 rounded-full px-4 text-[var(--text-muted)]"
              asChild
            >
              <Link href="/rewards">Rewards</Link>
            </Button>
          </div>
        </section>

        <Collapsible
          defaultOpen={false}
          className={`reveal-section reveal-d-6 ${surfacePremium} overflow-hidden rounded-2xl`}
        >
          <CollapsibleTrigger className="items-center border-b border-[var(--line)] px-4 py-4 transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)] sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <LayoutGrid className="h-4 w-4 shrink-0 text-[var(--text-faint)]" aria-hidden />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-sm font-medium text-[var(--text)] sm:text-base">
                    Markets & collateral
                  </span>
                  <InfoTip label="Markets" content={PORTFOLIO_COPY.positions} />
                </div>
                <Badge
                  variant="default"
                  className="w-fit rounded-full border-[var(--line)] bg-[var(--surface)] font-normal normal-case tracking-normal"
                >
                  {portfolio.data?.legs.length ?? 0} wallet
                  {vaultLegRows.length > 0 ? ` · ${vaultLegRows.length} vault` : ''}
                </Badge>
              </div>
            </div>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="border-t border-[var(--line)]">
              {portfolio.data && portfolio.data.legs.length === 0 && vaultLegRows.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-[var(--text-muted)] sm:px-5">
                  No positions yet.{' '}
                  <Link
                    href="/faucet"
                    className="text-[var(--text)] underline-offset-4 hover:underline"
                  >
                    Get test positions →
                  </Link>
                </p>
              ) : (
                <>
                  <div className="hidden border-b border-[var(--line)] bg-[var(--surface)] px-5 py-2.5 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-4">
                    <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                      Market
                    </span>
                    <span className="text-right text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                      Floor
                    </span>
                    <span className="text-right text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                      Status
                    </span>
                  </div>
                  <ul className="divide-y divide-[var(--line)]">
                    {portfolio.data?.legs.map((leg, i) => (
                      <CollateralLegRow
                        key={leg.conditionId + String(i)}
                        title={leg.marketTitle || 'Untitled market'}
                        floorAtomic={leg.floorPairsAtomic}
                        status={
                          leg.isAllowlisted ? (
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
                          )
                        }
                      />
                    ))}
                    {vaultLegRows.map((leg) => (
                      <CollateralLegRow
                        key={`${leg.loanId}-${leg.conditionId}`}
                        vault
                        title={leg.marketTitle || 'Loan collateral'}
                        floorAtomic={leg.floorPairsAtomic}
                        loanHref={`/loans/${leg.loanId}`}
                        status={
                          <Badge className="rounded-full font-normal normal-case tracking-normal">
                            In vault
                          </Badge>
                        }
                      />
                    ))}
                  </ul>
                </>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>

        <Collapsible
          defaultOpen={false}
          className={`reveal-section reveal-d-6 ${surfacePremium} rounded-2xl`}
        >
          <CollapsibleTrigger className="items-center px-4 py-4 transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)] sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="text-sm font-medium text-[var(--text-muted)]">
                Collateral breakdown
              </span>
              <InfoTip label="Breakdown" content={PORTFOLIO_COPY.breakdown} />
            </div>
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

function CollateralLegRow({
  title,
  floorAtomic,
  status,
  loanHref,
  vault = false,
}: {
  title: string;
  floorAtomic: string;
  status: ReactNode;
  loanHref?: string;
  vault?: boolean;
}) {
  return (
    <li className={vault ? 'bg-[color-mix(in_srgb,var(--blue)_4%,transparent)]' : undefined}>
      <div className="flex items-start justify-between gap-3 px-4 py-3.5 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-4 sm:px-5 sm:py-4">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-medium leading-snug text-[var(--text)]">{title}</p>
          {loanHref ? (
            <Link
              href={loanHref}
              className="inline-block text-xs text-[var(--blue)] underline-offset-4 hover:underline"
            >
              View loan
            </Link>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5 sm:items-end sm:justify-self-end">
          <Money variant="stat" atomic={floorAtomic} symbol="" decimals={2} />
          <div className="sm:hidden">{status}</div>
        </div>
        <div className="hidden justify-self-end sm:block">{status}</div>
      </div>
    </li>
  );
}

function OverviewCell({
  label,
  children,
  note,
  footer,
}: {
  label: string;
  children: ReactNode;
  note?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-sm text-[var(--text-muted)]">{label}</p>
      <div className="tabular-nums">{children}</div>
      {note ? <p className="text-xs text-[var(--text-faint)]">{note}</p> : null}
      {footer}
    </div>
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
