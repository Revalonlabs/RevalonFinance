'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import clsx from 'clsx';
import { Calendar, CircleDollarSign, HandCoins, Lock } from 'lucide-react';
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
import { useSystemStatus } from '@/hooks/useAdmin';
import { Money } from '@/components/Money';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { surfacePremium } from '@/lib/chrome';
import { timeOfDayGreeting } from '@/lib/time-greeting';
import { configuredChainLabel } from '@/lib/network';
import { borrowablePoolFootnote } from '@/lib/pool-footnotes';
import { formatUSDC } from '@revalon/types';
import { PendingOpenBanner } from '@/components/PendingOpenBanner';
import {
  aggregateActiveLoans,
  aggregateVaultCollateral,
  sumAtomic,
  totalPositionValueAtomic,
} from '@/lib/portfolio-dashboard';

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
  const status = useSystemStatus();
  const loans = useLoans(wallet);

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

  const loanTotals = useMemo(() => aggregateActiveLoans(loanRows), [loanRows]);
  const vaultCollateral = useMemo(() => aggregateVaultCollateral(loanRows), [loanRows]);
  const hasActiveLoan = loanTotals.count > 0;
  const hasVaultCollateral =
    BigInt(vaultCollateral.floorAtomic) > 0n || BigInt(vaultCollateral.riskAtomic) > 0n;

  const walletBorrowable = portfolio.data?.breakdown.borrowableNowAtomic ?? '0';
  const walletFloor = portfolio.data?.breakdown.floorAtomic ?? '0';
  const walletRisk = portfolio.data?.breakdown.riskAtomic ?? '0';

  const lockedFloorDisplay = hasVaultCollateral ? vaultCollateral.floorAtomic : walletFloor;
  const lockedRiskDisplay = hasVaultCollateral ? vaultCollateral.riskAtomic : walletRisk;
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
  const trailApyPct = ((stats.data?.trailing30dApyBps ?? 0) / 100).toFixed(2);
  const utilPct = ((stats.data?.utilisationBps ?? 0) / 100).toFixed(1);
  const showBackgroundSync = portfolio.isFetching && !portfolio.isPending;
  const showProfilePrompt =
    authenticated &&
    !!wallet &&
    hasToken &&
    profile.isSuccess &&
    !profile.data?.displayName?.trim();

  return (
    <div className="space-y-10 pb-20">
      {showProfilePrompt ? (
        <aside
          className="reveal-section reveal-d-0 flex flex-col gap-3 rounded-2xl border border-[color-mix(in_srgb,var(--blue)_35%,var(--line))] bg-[color-mix(in_srgb,var(--blue)_6%,var(--surface))] p-4 sm:flex-row sm:items-center sm:justify-between"
          role="status"
        >
          <div className="min-w-0 space-y-1">
            <p className="eyebrow text-[var(--text)]">Profile</p>
            <p className="text-sm text-[var(--text-muted)]">
              How should we call you? Add a display name once — we&apos;ll use it across the app
              (you can change it anytime in Settings).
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
      {/* Hero */}
      <section
        className={clsx(
          'reveal-section reveal-d-1 flex flex-wrap items-start gap-6',
          showBackgroundSync && 'justify-between',
        )}
      >
        <div className="min-w-0 max-w-2xl space-y-3">
          <p className="eyebrow">{configuredChainLabel()}</p>
          <h1 className="text-4xl font-semibold tracking-tight text-[var(--text)] md:text-5xl">
            {timeOfDayGreeting()}, {displayGreetingName}
          </h1>
          <p className="text-[15px] leading-relaxed text-[var(--text-muted)]">
            Your prediction market collateral and borrow base — floor pairs unlock liquidity.
          </p>
        </div>
        {showBackgroundSync ? (
          <p
            className="flex shrink-0 items-center gap-2 text-[12px] text-[var(--text-faint)]"
            aria-live="polite"
          >
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--green)] opacity-35" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--green)]" />
            </span>
            Updating
          </p>
        ) : null}
      </section>

      {/* Top metrics */}
      <section className="reveal-section reveal-d-2 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <DashboardMetric
          icon={<CircleDollarSign className="h-4 w-4" strokeWidth={1.75} />}
          label="Borrowable now"
          value={<Money variant="display" atomic={walletBorrowable} />}
          sub={
            hasActiveLoan ? (
              <span>
                Wallet is empty —{' '}
                <span className="text-[var(--text)]">
                  {vaultCollateral.marketCount} market{vaultCollateral.marketCount === 1 ? '' : 's'}{' '}
                  locked in vault
                </span>
                . Repay to unlock borrow capacity.
              </span>
            ) : (
              borrowablePoolFootnote(stats.data)
            )
          }
        />
        <DashboardMetric
          icon={<HandCoins className="h-4 w-4" strokeWidth={1.75} />}
          label="Yield earned"
          value={
            hasLenderPosition ? (
              !lender.data!.indexerSynced ? (
                <span className="font-mono text-[var(--text-muted)]">—</span>
              ) : (
                <Money variant="display" atomic={lender.data!.yieldEarned.toAtomic()} />
              )
            ) : (
              <Money variant="display" atomic="0" />
            )
          }
          sub={
            hasLenderPosition && lender.data!.indexerSynced === false
              ? 'indexer rebuilding — value & rate above are accurate'
              : `${trailApyPct}% trailing (30d avg) · ${spotApyPct}% lender tier rate`
          }
        />
        <DashboardMetric
          icon={<Lock className="h-4 w-4" strokeWidth={1.75} />}
          label="Collateral locked"
          value={<Money variant="display" atomic={lockedFloorDisplay} />}
          sub={
            hasVaultCollateral
              ? `${vaultCollateral.marketCount} markets in RelayVault · floor pairs + ${formatUSDC(lockedRiskDisplay, { decimals: 0 })} risk`
              : `${portfolio.data?.legs.length ?? 0} markets · floor pairs`
          }
        />
        <DashboardMetric
          icon={<Calendar className="h-4 w-4" strokeWidth={1.75} />}
          label={hasActiveLoan ? 'Outstanding debt' : 'System mode'}
          value={
            hasActiveLoan ? (
              <Money variant="display" atomic={loanTotals.outstandingAtomic} />
            ) : (
              <span className="text-[clamp(1.25rem,2.5vw,1.75rem)] font-semibold tracking-tight text-[var(--green)]">
                {status.data?.mode ?? 'NORMAL'}
              </span>
            )
          }
          sub={
            hasActiveLoan
              ? `${loanTotals.count} active loan · principal ${formatUSDC(loanTotals.principalAtomic, { decimals: 0 })}`
              : undefined
          }
        />
      </section>

      {/* Active loans + protocol pulse */}
      <section className="reveal-section reveal-d-3 grid gap-5 lg:grid-cols-2">
        <Card className={surfacePremium}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Active loans</CardTitle>
            {activeLoans.length > 0 || pendingOpens.length > 0 ? (
              <Badge variant="default" className="rounded-full font-mono text-[11px]">
                {[
                  activeLoans.length > 0 ? `${activeLoans.length} open` : null,
                  pendingOpens.length > 0 ? `${pendingOpens.length} confirming` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Badge>
            ) : null}
          </CardHeader>
          <CardContent className="px-6 pb-6 pt-0">
            <PendingOpenBanner items={pendingOpens} />
            {activeLoans.length === 0 && pendingOpens.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] px-6 py-12 text-center">
                <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                  No active loans — borrow against your floor pairs to see them here.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[var(--line)]">
                <table className="w-full min-w-[320px] text-sm">
                  <thead>
                    <tr className="eyebrow border-b border-[var(--line)] bg-[var(--surface)] text-left">
                      <th className="px-4 py-3 font-medium">Market</th>
                      <th className="px-4 py-3 font-medium">Principal</th>
                      <th className="px-4 py-3 font-medium">Maturity</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeLoans.map((loan) => (
                      <tr
                        key={loan.loanId}
                        className="border-t border-[var(--line)] transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_65%,transparent)]"
                      >
                        <td
                          className="max-w-[160px] truncate px-4 py-3 font-mono text-[13px]"
                          title={loan.loanId}
                        >
                          {loan.loanId.slice(0, 12)}…
                        </td>
                        <td className="px-4 py-3">
                          <Money atomic={loan.principalAtomic} decimals={2} />
                        </td>
                        <td className="px-4 py-3 font-mono text-[13px] text-[var(--text-muted)]">
                          {new Date(loan.maturityTs * 1000).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className={surfacePremium}>
          <CardHeader className="pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Protocol pulse</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-6 gap-y-8 px-6 pb-6 pt-0">
            <PulseStat
              label="Total deposits"
              value={<Money variant="display" atomic={stats.data?.totalDepositsAtomic} />}
            />
            <PulseStat
              label="Utilisation"
              value={
                <span className="text-[clamp(1.1rem,2vw,1.5rem)] font-semibold tabular-nums text-[var(--green)]">
                  {utilPct}%
                </span>
              }
            />
            <PulseStat
              label="APY current"
              value={
                <span className="text-[clamp(1.1rem,2vw,1.5rem)] font-semibold tabular-nums text-[var(--green)]">
                  {spotApyPct}%
                </span>
              }
            />
            <PulseStat
              label={hasActiveLoan ? 'Position value' : 'Borrow base'}
              value={
                <Money
                  variant="display"
                  atomic={hasActiveLoan ? totalEconomicAtomic : walletBorrowable}
                />
              }
            />
          </CardContent>
        </Card>
      </section>

      {/* Quick actions */}
      <section className="reveal-section reveal-d-4 flex flex-wrap gap-3">
        <Link href="/borrow">
          <Button size="lg" className="h-11 rounded-full px-7">
            Borrow against positions
          </Button>
        </Link>
        <Link href="/earn">
          <Button variant="secondary" size="lg" className="h-11 rounded-full px-7">
            Deposit to earn
          </Button>
        </Link>
        <Link href="/kalshi">
          <Button variant="ghost" size="lg" className="h-11 rounded-full border px-7">
            Add Kalshi positions
          </Button>
        </Link>
        <Link href="/rewards">
          <Button variant="ghost" size="lg" className="h-11 rounded-full border px-7">
            View rewards
          </Button>
        </Link>
      </section>

      {/* Lending position */}
      <Card className={`reveal-section reveal-d-5 ${surfacePremium}`}>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-6">
          <div className="min-w-0 space-y-2">
            <CardTitle className="text-lg font-semibold tracking-tight">Lending position</CardTitle>
            <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-muted)]">
              Your share of{' '}
              <span className="font-mono text-[13px] text-[var(--text)]">RelayLendingPool</span> —
              origination fee split 60% / 30% / 10%.
            </p>
          </div>
          <Link href="/earn">
            <Button variant="secondary" size="sm" className="rounded-full px-5">
              {hasLenderPosition ? 'Manage' : 'Deposit'}
            </Button>
          </Link>
        </CardHeader>
        <CardContent className="px-6 pb-8 pt-8">
          {hasLenderPosition ? (
            <div className="grid gap-8 md:grid-cols-4 md:items-start">
              <DetailStat
                label="Cost basis"
                value={
                  !lender.data!.indexerSynced ? (
                    <span className="font-mono text-[var(--text-muted)]">—</span>
                  ) : (
                    <Money variant="display" atomic={lender.data!.costBasis.toAtomic()} />
                  )
                }
              />
              <DetailStat
                label="Current value"
                value={
                  <Money variant="display" accent atomic={lender.data!.currentValue.toAtomic()} />
                }
              />
              <DetailStat
                label="Yield earned"
                value={
                  !lender.data!.indexerSynced ? (
                    <span className="font-mono text-[var(--text-muted)]">—</span>
                  ) : (
                    <Money variant="display" atomic={lender.data!.yieldEarned.toAtomic()} />
                  )
                }
              />
              <div className="rounded-2xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_90%,transparent)] p-5 shadow-[inset_0_1px_0_0_var(--portfolio-inset)]">
                <p className="eyebrow">rlUSDC balance</p>
                <div className="mt-2">
                  <Money
                    variant="display"
                    atomic={lender.data!.rlUsdcBalance.toAtomic()}
                    symbol="rlUSDC"
                  />
                </div>
                <p className="mt-3 font-mono text-[11px] text-[var(--text-faint)]">
                  Exchange rate: {lender.data!.exchangeRate}
                </p>
              </div>
            </div>
          ) : (
            <p className="py-4 text-center text-sm text-[var(--text-muted)]">
              No lender deposits yet.{' '}
              <Link
                href="/earn"
                className="font-medium text-[var(--text)] underline-offset-4 hover:underline"
              >
                Open a lending position →
              </Link>
            </p>
          )}
        </CardContent>
      </Card>

      {/* Position legs */}
      <Card className={`reveal-section reveal-d-6 ${surfacePremium} overflow-hidden`}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-5">
          <CardTitle className="text-lg font-semibold tracking-tight">Position legs</CardTitle>
          <span className="font-mono text-[11px] text-[var(--text-faint)]">
            {portfolio.data?.legs.length ?? 0} in wallet
            {vaultLegRows.length > 0 ? ` · ${vaultLegRows.length} in vault` : ''} · policy v
            {portfolio.data?.policyVersion}
          </span>
        </CardHeader>
        <CardContent className="px-0 pb-0 pt-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="eyebrow border-b border-[var(--line)] bg-[var(--surface)] text-left">
                  <th className="px-6 py-4 font-medium">Market</th>
                  <th className="px-6 py-4 text-right font-medium">YES</th>
                  <th className="px-6 py-4 text-right font-medium">NO</th>
                  <th className="px-6 py-4 text-right font-medium">Floor</th>
                  <th className="px-6 py-4 text-right font-medium">Residual</th>
                  <th className="px-6 py-4 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {portfolio.data?.legs.map((leg, i) => (
                  <tr
                    key={leg.conditionId + String(i)}
                    className="border-t border-[var(--line)] transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_55%,transparent)]"
                  >
                    <td className="px-6 py-5">
                      <div className="font-medium leading-snug text-[var(--text)]">
                        {leg.marketTitle || 'Untitled market'}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[var(--text-faint)]">
                        {leg.conditionId.slice(0, 18)}…
                      </div>
                    </td>
                    <td className="px-6 py-5 text-right font-mono">
                      <Money atomic={leg.yesBalanceAtomic} symbol="" decimals={2} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono">
                      <Money atomic={leg.noBalanceAtomic} symbol="" decimals={2} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono text-[var(--green)]">
                      <Money atomic={leg.floorPairsAtomic} symbol="" decimals={2} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono">
                      <Money atomic={leg.residualAtomic} symbol="" decimals={2} />
                      {leg.residualSide !== 'NONE' && (
                        <span className="ml-1 text-[11px] text-[var(--text-faint)]">
                          {leg.residualSide}
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-5 text-right">
                      {leg.isAllowlisted ? (
                        <Badge variant="success" className="rounded-full">
                          Allowlisted
                        </Badge>
                      ) : (
                        <Badge variant="warning" className="rounded-full">
                          {leg.unsupportedReason || 'Unsupported'}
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
                    <td className="px-6 py-5">
                      <div className="font-medium text-[var(--text)]">
                        {leg.marketTitle || 'Loan collateral'}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[var(--text-faint)]">
                        <Link
                          href={`/loans/${leg.loanId}`}
                          className="text-[var(--blue)] hover:underline"
                        >
                          View loan
                        </Link>
                      </div>
                    </td>
                    <td className="px-6 py-5 text-right font-mono">
                      <Money atomic={leg.yesQtyAtomic} symbol="" decimals={2} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono">
                      <Money atomic={leg.noQtyAtomic} symbol="" decimals={2} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono text-[var(--green)]">
                      <Money atomic={leg.floorPairsAtomic} symbol="" decimals={2} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono">
                      <Money atomic={leg.residualAtomic} symbol="" decimals={2} />
                    </td>
                    <td className="px-6 py-5 text-right">
                      <Badge className="rounded-full">Locked in vault</Badge>
                    </td>
                  </tr>
                ))}
                {portfolio.data &&
                  portfolio.data.legs.length === 0 &&
                  vaultLegRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-12 text-center">
                        <p className="text-[var(--text-muted)]">
                          No Polymarket positions found for this wallet.
                        </p>
                        <div className="mt-5 flex flex-wrap justify-center gap-3">
                          <Link href="/faucet">
                            <Button className="rounded-full">Get test positions →</Button>
                          </Link>
                        </div>
                      </td>
                    </tr>
                  )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Floor / risk / unsupported */}
      <section className="reveal-section reveal-d-6 grid gap-4 md:grid-cols-3">
        <DetailStat
          label="Floor (mergeable pairs)"
          value={
            <Money
              variant="display"
              atomic={sumAtomic([walletFloor, vaultCollateral.floorAtomic])}
            />
          }
          bordered
        />
        <DetailStat
          label="Risk (residual at mark)"
          value={
            <Money variant="display" atomic={sumAtomic([walletRisk, vaultCollateral.riskAtomic])} />
          }
          bordered
        />
        <DetailStat
          label="Unsupported"
          value={<Money variant="display" atomic={portfolio.data?.breakdown.unsupportedAtomic} />}
          bordered
        />
      </section>

      <div className="reveal-section reveal-d-6 flex justify-end pt-2">
        <Link href="/borrow">
          <Button size="lg" className="rounded-full px-10">
            Continue to borrow →
          </Button>
        </Link>
      </div>
    </div>
  );
}

function DashboardMetric({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  /** Optional — omit when there is nothing factual to add under the headline figure */
  sub?: React.ReactNode;
}) {
  const subClass =
    typeof sub === 'string'
      ? 'text-[13px] font-medium tracking-tight text-[var(--green)]'
      : 'text-[13px] leading-relaxed text-[var(--text-muted)]';

  return (
    <Card className={surfacePremium}>
      <CardContent className="p-6">
        <div className="flex gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            {icon}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="eyebrow leading-none">{label}</p>
            <div className="min-h-[2.5rem]">{value}</div>
            {sub ? <p className={subClass}>{sub}</p> : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function PulseStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-2">
      <p className="eyebrow">{label}</p>
      <div className="tabular-nums">{value}</div>
    </div>
  );
}

function DetailStat({
  label,
  value,
  bordered,
}: {
  label: string;
  value: React.ReactNode;
  bordered?: boolean;
}) {
  const inner = (
    <>
      <p className="eyebrow">{label}</p>
      <div className="mt-3">{value}</div>
    </>
  );
  if (bordered) {
    return (
      <Card className={surfacePremium}>
        <CardContent className="p-6">{inner}</CardContent>
      </Card>
    );
  }
  return <div>{inner}</div>;
}
