'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import {
  CalendarDays,
  CheckCircle2,
  CircleHelp,
  FileSignature,
  HandCoins,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { usePortfolio } from '@/hooks/usePortfolio';
import { useCreateQuote, useLoans, useOpenLoan } from '@/hooks/useLoans';
import { usePoolStats } from '@/hooks/usePool';
import { useWalletStablecoins } from '@/hooks/useWalletStablecoins';
import { useMounted } from '@/hooks/useMounted';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { FaucetBorrowPrompt } from '@/components/FaucetBorrowPrompt';
import { CelebrationBurst } from '@/components/CelebrationBurst';
import { TxLink } from '@/components/TxLink';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import dynamic from 'next/dynamic';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

// Calendar pulls in react-day-picker + date-fns (~40 KB gzipped) and is only
// rendered inside the Popover when the user opens "Pick a custom maturity
// date". Lazy-load it so the initial /borrow chunk stays lean. SSR is
// disabled because Calendar relies on browser locale APIs.
const Calendar = dynamic(() => import('@/components/ui/calendar').then((m) => m.Calendar), {
  ssr: false,
  loading: () => (
    <div className="h-[320px] w-[280px] animate-pulse rounded-xl bg-[var(--surface)]" />
  ),
});
// Select removed — the term picker is now preset chips + Calendar popover.
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { QuoteResponse } from '@revalon/types';
import {
  BORROW_TERM_MAX_DAYS,
  BORROW_TERM_MIN_DAYS,
  BorrowFormSchema,
  type BorrowFormValues,
  MIN_LOAN_PRINCIPAL_ATOMIC,
  MIN_LOAN_PRINCIPAL_USDC,
  parseUSDC,
  formatUSDC,
} from '@revalon/types';
import { track } from '@/lib/analytics';
import { getClient } from '@/lib/api';
import { clearFaucetJourneyPending, isFaucetJourneyPending } from '@/lib/faucet-journey';
import { shouldCelebrateFirstLoanOpen } from '@/lib/first-loan-celebration';
import { surfacePremium } from '@/lib/chrome';
import { RevalonAPIError, Portfolio } from '@revalon/sdk';
import { toUserMessage } from '@/lib/api-errors';
import { formatOpenLoanError } from '@/lib/loan-open-errors';
import { InfoTip } from '@/components/layout/InfoTip';
import { PageChrome } from '@/components/layout/PageChrome';
import { TooltipProvider } from '@/components/ui/tooltip';

const OVERVIEW_TIP = 'What you owe and cash in your wallet.';

const BORROW_COPY = {
  about:
    'Borrow against your prediction-market positions without selling them. Pick amount and term, get a quote, then confirm in your wallet.',
  available: 'Most you can borrow today against your positions.',
  amountToRepay: 'Pay this to unlock your collateral.',
  activeLoan:
    'You already have an open loan — collateral is locked in the vault. Repay first to borrow again.',
  quote: 'Short-lived signed offer. Confirm in your wallet.',
  snapshot:
    'Portfolio snapshot ID used to price your collateral. Refresh portfolio if positions changed.',
} as const;

/** Collapses repeated per-market LTV lines from the API into one readable string. */
function formatLtvExplanation(explanation?: string) {
  if (!explanation?.trim()) {
    return 'How much we lend against your locked floor pairs — computed from your portfolio snapshot.';
  }
  const unique = [
    ...new Set(
      explanation
        .split(/\s*[|·]\s*/)
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ];
  return unique.length > 0 ? unique.join(' · ') : explanation.trim();
}

const TERM_PRESETS: ReadonlyArray<{ label: string; days: number }> = [
  { label: '1d', days: 1 },
  { label: '7d', days: 7 },
  { label: '14d', days: 14 },
  { label: '30d', days: 30 },
  { label: '60d', days: 60 },
];

const DAY_SECONDS = 86_400;
const DAY_MS = DAY_SECONDS * 1000;

/** Returns midnight of today in the local timezone — the calendar's "from" anchor. */
function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Floors a Date to local midnight so date diffs ignore the time component. */
function startOfDay(d: Date): Date {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** First local-midnight of the month containing `d`. */
function startOfMonth(d: Date): Date {
  const copy = startOfDay(d);
  copy.setDate(1);
  return copy;
}

/** Whole days between two local-midnight dates. Rounds via Math.round to absorb DST drift. */
function diffInDays(later: Date, earlier: Date): number {
  return Math.round((startOfDay(later).getTime() - startOfDay(earlier).getTime()) / DAY_MS);
}

/** Converts a `termDays` string into the local maturity date for display. */
function maturityDateFromTermDays(days: number): Date {
  const d = startOfToday();
  d.setDate(d.getDate() + days);
  return d;
}

const DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export default function BorrowPage() {
  const wallet = useWalletAddress();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const fromFaucet = searchParams.get('from') === 'faucet';
  const prefilledFromFaucet = useRef(false);
  const portfolio = usePortfolio(wallet);
  const pool = usePoolStats();
  const walletStablecoins = useWalletStablecoins(wallet);
  const createQuote = useCreateQuote();
  const openLoan = useOpenLoan(wallet);
  const borrowerLoans = useLoans(wallet);

  const activeLoanCount = useMemo(
    () => (borrowerLoans.data?.loans ?? []).filter((l) => l.state === 'active').length,
    [borrowerLoans.data?.loans],
  );
  const firstActiveLoan = useMemo(
    () => (borrowerLoans.data?.loans ?? []).find((l) => l.state === 'active'),
    [borrowerLoans.data?.loans],
  );
  const firstActiveLoanId = firstActiveLoan?.loanId;

  const {
    register,
    setValue,
    control,
    formState: { errors, isValid },
  } = useForm<BorrowFormValues>({
    resolver: zodResolver(BorrowFormSchema),
    mode: 'onChange',
    defaultValues: { principal: '100', termDays: '30' },
  });

  // useWatch (not form.watch) is the lint-approved subscription primitive.
  const principalInput = useWatch({ control, name: 'principal' });
  const termDays = useWatch({ control, name: 'termDays' });
  const termDaysNum = Number(termDays || '0');
  const termSecs = termDaysNum * DAY_SECONDS;

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [submittedTx, setSubmittedTx] = useState<string | null>(null);
  const [celebrateFirstLoan, setCelebrateFirstLoan] = useState(false);
  const [ltvDialogOpen, setLtvDialogOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => startOfMonth(startOfToday()));
  const mounted = useMounted();
  const [faucetPromptDismissed, setFaucetPromptDismissed] = useState(false);

  const maturityDate = useMemo(() => maturityDateFromTermDays(termDaysNum), [termDaysNum]);
  const isCustomTerm = !TERM_PRESETS.some((p) => p.days === termDaysNum);

  const setTermDays = (days: number) => {
    const clamped = Math.max(
      BORROW_TERM_MIN_DAYS,
      Math.min(BORROW_TERM_MAX_DAYS, Math.round(days)),
    );
    setValue('termDays', String(clamped), {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const calendarFrom = useMemo(() => {
    const d = startOfToday();
    d.setDate(d.getDate() + BORROW_TERM_MIN_DAYS);
    return d;
  }, []);
  const calendarTo = useMemo(() => {
    const d = startOfToday();
    d.setDate(d.getDate() + BORROW_TERM_MAX_DAYS);
    return d;
  }, []);
  const calendarStartMonth = useMemo(() => startOfMonth(calendarFrom), [calendarFrom]);
  const calendarEndMonth = useMemo(() => startOfMonth(calendarTo), [calendarTo]);

  const handleCalendarOpenChange = (open: boolean) => {
    if (open) {
      const target = startOfMonth(maturityDate);
      if (target < calendarStartMonth) setCalendarMonth(calendarStartMonth);
      else if (target > calendarEndMonth) setCalendarMonth(calendarEndMonth);
      else setCalendarMonth(target);
    }
    setCalendarOpen(open);
  };

  const borrowable = portfolio.data?.breakdown.borrowableNowAtomic ?? '0';
  const borrowableHuman = formatUSDC(borrowable, { compact: true });

  const principalAtomic = useMemo(() => {
    try {
      return parseUSDC(principalInput || '0');
    } catch {
      return '0';
    }
  }, [principalInput]);

  const borrowableBig = BigInt(borrowable || '0');
  const principalBig = BigInt(principalAtomic);
  const minPrincipalBig = BigInt(MIN_LOAN_PRINCIPAL_ATOMIC);
  const noPositions = borrowableBig === 0n;
  const belowProtocolMin = !noPositions && borrowableBig < minPrincipalBig;
  const overCap = !noPositions && principalBig > borrowableBig;
  const underMinPrincipal = principalBig > 0n && principalBig < minPrincipalBig;
  const principalError = errors.principal?.message;

  const utilPct = ((pool.data?.utilisationBps ?? 0) / 100).toFixed(1);
  const poolZone = pool.data?.zone;
  const poolIsStressed = poolZone === 'high' || poolZone === 'critical' || poolZone === 'emergency';

  const allowlistedMarkets = useMemo(
    () => (portfolio.data?.legs ?? []).filter((leg) => leg.isAllowlisted).length,
    [portfolio.data?.legs],
  );

  const canBorrowNow = borrowableBig >= minPrincipalBig;

  const hasPausedBorrowing = activeLoanCount > 0 && !canBorrowNow;
  const settlementSymbol = walletStablecoins.data?.settlementSymbol ?? 'USDC';
  const settlementInWallet = walletStablecoins.data?.settlementAtomic ?? '0';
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

  useEffect(() => {
    if (!wallet || !portfolio.data) return;
    track.portfolioViewed(wallet);
  }, [wallet, portfolio.data]);

  // Faucet onboarding: prefill max borrowable so first-time traders land ready
  // to request a quote in one tap (principal + default 30d term already set).
  useEffect(() => {
    if (!fromFaucet || prefilledFromFaucet.current || !portfolio.data) return;
    const borrowableAtomic = portfolio.data.breakdown.borrowableNowAtomic ?? '0';
    if (BigInt(borrowableAtomic) < minPrincipalBig) return;
    prefilledFromFaucet.current = true;
    setValue('principal', formatUSDC(borrowableAtomic, { compact: true, commas: false }), {
      shouldValidate: true,
      shouldDirty: true,
    });
    document
      .getElementById('borrow-principal')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [fromFaucet, portfolio.data, setValue, minPrincipalBig]);

  const showFaucetPrompt =
    !faucetPromptDismissed && (fromFaucet || (mounted && isFaucetJourneyPending()));

  const dismissFaucetPrompt = () => {
    setFaucetPromptDismissed(true);
    clearFaucetJourneyPending();
  };

  return (
    <TooltipProvider delayDuration={200}>
      <CelebrationBurst
        active={celebrateFirstLoan}
        onComplete={() => setCelebrateFirstLoan(false)}
      />
      <div className="space-y-8 pb-20">
        <PageChrome
          className="reveal-section reveal-d-1"
          icon={
            <HandCoins
              className="h-6 w-6 shrink-0 text-[var(--text-muted)]"
              strokeWidth={1.75}
              aria-hidden
            />
          }
          title="Borrow"
          description="Get USDC against your positions — keep your market view."
          aboutLabel="How borrowing works"
          aboutContent={BORROW_COPY.about}
        />

        {showFaucetPrompt && (canBorrowNow || fromFaucet) ? (
          <section className="reveal-section reveal-d-1">
            <FaucetBorrowPrompt variant="scroll" onDismiss={dismissFaucetPrompt} />
          </section>
        ) : null}

        <section className="reveal-section reveal-d-2">
          <Card className={surfacePremium}>
            <CardContent className="space-y-5 p-6">
              {hasPausedBorrowing && firstActiveLoan ? (
                <>
                  <p className="flex items-center gap-1 text-sm text-[var(--text-muted)]">
                    Summary
                    <InfoTip label="Summary" content={OVERVIEW_TIP} />
                  </p>
                  <div className="grid gap-6 sm:grid-cols-2">
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm text-[var(--text-muted)]">You owe</p>
                      <Money
                        variant="display"
                        atomic={firstActiveLoan.outstandingDebtAtomic}
                        symbol={settlementSymbol}
                      />
                      <p className="text-xs text-[var(--text-faint)]">Due {activeLoanDueLabel}</p>
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm text-[var(--text-muted)]">In wallet</p>
                      <Money
                        variant="display"
                        atomic={settlementInWallet}
                        symbol={settlementSymbol}
                      />
                      <p
                        className={`text-xs ${enoughToRepay ? 'text-[var(--green)]' : 'text-[var(--text-faint)]'}`}
                      >
                        {walletNote}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
                    {firstActiveLoanId ? (
                      <Button className="rounded-full px-6" asChild>
                        <Link href={`/loans/${firstActiveLoanId}`}>Repay loan</Link>
                      </Button>
                    ) : null}
                    <Button variant="secondary" className="rounded-full px-6" asChild>
                      <Link href="/loans">All loans</Link>
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm text-[var(--text-muted)]">Can borrow</p>
                      <Money variant="display" atomic={borrowable} />
                      {noPositions ? (
                        <p className="text-xs text-[var(--text-faint)]">
                          <Link
                            href="/faucet"
                            className="text-[var(--text)] underline-offset-4 hover:underline"
                          >
                            Get test positions
                          </Link>{' '}
                          to borrow against your markets.
                        </p>
                      ) : belowProtocolMin ? (
                        <p className="text-xs text-[var(--text-faint)]">
                          Your collateral supports {borrowableHuman} USDC, but the minimum loan is{' '}
                          {MIN_LOAN_PRINCIPAL_USDC} USDC.
                        </p>
                      ) : (
                        <p className="text-xs text-[var(--text-faint)]">
                          {allowlistedMarkets > 0
                            ? `${allowlistedMarkets} market${allowlistedMarkets === 1 ? '' : 's'} in your wallet · min ${MIN_LOAN_PRINCIPAL_USDC} USDC per loan`
                            : `Minimum loan ${MIN_LOAN_PRINCIPAL_USDC} USDC`}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {canBorrowNow ? (
                        <Button className="rounded-full px-6" asChild>
                          <a href="#borrow-form">Set amount</a>
                        </Button>
                      ) : (
                        <Button variant="secondary" className="rounded-full px-6" asChild>
                          <Link href="/portfolio">View portfolio</Link>
                        </Button>
                      )}
                      {activeLoanCount > 0 ? (
                        <Button variant="secondary" className="rounded-full px-6" asChild>
                          <Link href="/loans">All loans</Link>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </>
              )}

              {poolIsStressed && !hasPausedBorrowing ? (
                <p className="rounded-xl border border-[color-mix(in_srgb,var(--amber)_35%,var(--line))] bg-[color-mix(in_srgb,var(--amber)_8%,transparent)] px-4 py-3 text-sm text-[var(--text-muted)]">
                  {poolZone === 'high'
                    ? `The lending pool is ${utilPct}% full — large borrows may take longer.`
                    : `The lending pool is nearly full (${utilPct}%) — try a smaller amount or check back soon.`}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </section>

        <div
          id="borrow-form"
          className="reveal-section reveal-d-3 scroll-mt-24 grid gap-4 lg:grid-cols-[1.2fr_1fr]"
        >
          <Card className={surfacePremium}>
            <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 border-b border-[var(--line)] py-4">
              <CardTitle className="text-base font-medium">Loan amount & term</CardTitle>
              {portfolio.isFetching && !portfolio.isPending ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
                  <RefreshCw className="h-3 w-3 animate-spin" aria-hidden />
                  Updating…
                </span>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-6 px-6 pb-6 pt-0">
              <div className="space-y-2">
                <Label
                  htmlFor="borrow-principal"
                  className="text-sm font-medium text-[var(--text-muted)]"
                >
                  Amount (USDC)
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="borrow-principal"
                    {...register('principal')}
                    inputMode="decimal"
                    aria-label="Loan principal in USDC"
                    aria-invalid={!!principalError}
                    aria-describedby={
                      principalError ? 'borrow-principal-error' : 'borrow-principal-hint'
                    }
                    className="h-11 min-w-0 flex-1 rounded-xl border-[var(--line)] bg-[var(--surface)] font-mono text-sm"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-11 shrink-0 rounded-full px-4"
                    onClick={() =>
                      setValue(
                        'principal',
                        formatUSDC(borrowable, { compact: true, commas: false }),
                        {
                          shouldValidate: true,
                          shouldDirty: true,
                        },
                      )
                    }
                  >
                    Max
                  </Button>
                </div>
                <p id="borrow-principal-hint" className="text-[13px] text-[var(--text-muted)]">
                  Limit{' '}
                  <span className="tabular-nums text-[var(--text)]">{borrowableHuman} USDC</span>
                  <span className="text-[var(--text-faint)]">
                    {' '}
                    · Min {MIN_LOAN_PRINCIPAL_USDC} USDC
                  </span>
                  {overCap ? <span className="ml-2 text-rose-400">Exceeds your limit.</span> : null}
                  {underMinPrincipal ? (
                    <span className="ml-2 text-rose-400">
                      Below the {MIN_LOAN_PRINCIPAL_USDC} USDC minimum.
                    </span>
                  ) : null}
                </p>
                {principalError ? (
                  <p
                    id="borrow-principal-error"
                    role="alert"
                    className="text-[13px] font-medium text-rose-400"
                  >
                    {principalError}
                  </p>
                ) : null}
                {noPositions ? (
                  <div className="rounded-xl border border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_12%,var(--surface))] px-4 py-3 text-sm text-[var(--text-muted)]">
                    No positions yet.{' '}
                    <Link
                      href="/faucet"
                      className="font-medium text-[var(--text)] underline-offset-4 hover:underline"
                    >
                      Get test positions
                    </Link>
                  </div>
                ) : belowProtocolMin ? (
                  <div className="rounded-xl border border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_12%,var(--surface))] px-4 py-3 text-sm text-[var(--text-muted)]">
                    Your borrow base is {borrowableHuman} USDC, but the minimum loan is{' '}
                    {MIN_LOAN_PRINCIPAL_USDC} USDC.{' '}
                    <Link
                      href="/faucet"
                      className="font-medium text-[var(--text)] underline-offset-4 hover:underline"
                    >
                      Mint more mock positions
                    </Link>{' '}
                    to reach the floor.
                  </div>
                ) : null}
              </div>

              <div className="space-y-2">
                <div className="flex items-end justify-between gap-2">
                  <Label
                    htmlFor="borrow-term"
                    className="text-sm font-medium text-[var(--text-muted)]"
                  >
                    Repay by
                  </Label>
                  <span
                    className="text-[12px] tabular-nums text-[var(--text-muted)]"
                    aria-live="polite"
                  >
                    Matures{' '}
                    <span className="font-mono text-[var(--text)]">
                      {DATE_FORMATTER.format(maturityDate)}
                    </span>
                  </span>
                </div>
                <div
                  id="borrow-term"
                  role="radiogroup"
                  aria-label="Loan term"
                  className="flex flex-wrap items-center gap-2"
                >
                  {TERM_PRESETS.map((p) => {
                    const active = !isCustomTerm && termDaysNum === p.days;
                    return (
                      <button
                        key={p.days}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setTermDays(p.days)}
                        className={clsx(
                          'inline-flex h-9 min-w-[3.5rem] items-center justify-center rounded-full border px-4 text-sm font-medium tracking-tight',
                          'transition-[color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40',
                          active
                            ? 'border-transparent bg-[var(--text)] text-[var(--bg)] shadow-[inset_0_1px_0_0_color-mix(in_srgb,white_22%,transparent)]'
                            : 'border-[var(--line)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]',
                        )}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                  <Popover open={calendarOpen} onOpenChange={handleCalendarOpenChange}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        aria-expanded={calendarOpen}
                        aria-label={
                          isCustomTerm
                            ? `Custom term ${termDaysNum} days, open calendar to change`
                            : 'Pick a custom maturity date'
                        }
                        className={clsx(
                          'inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm font-medium tracking-tight',
                          'transition-[color,background-color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40',
                          isCustomTerm
                            ? 'border-transparent bg-[var(--text)] text-[var(--bg)] shadow-[inset_0_1px_0_0_color-mix(in_srgb,white_22%,transparent)]'
                            : 'border-[var(--line)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]',
                        )}
                      >
                        <CalendarDays className="h-3.5 w-3.5" aria-hidden />
                        {isCustomTerm ? `${termDaysNum}d · custom` : 'Custom'}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      sideOffset={8}
                      collisionPadding={16}
                      className="w-[min(calc(100vw-2rem),16.75rem)] p-1.5"
                    >
                      <Calendar
                        mode="single"
                        required
                        selected={maturityDate}
                        onSelect={(date) => {
                          if (!date) return;
                          const days = diffInDays(date, startOfToday());
                          setTermDays(days);
                          setCalendarOpen(false);
                        }}
                        disabled={{ before: calendarFrom, after: calendarTo }}
                        startMonth={calendarStartMonth}
                        endMonth={calendarEndMonth}
                        month={calendarMonth}
                        onMonthChange={setCalendarMonth}
                        className="mx-auto"
                      />
                      <p className="mt-1.5 border-t border-[var(--line)] px-1 pt-1.5 text-[10px] leading-snug text-[var(--text-faint)]">
                        {`Pick a date ${BORROW_TERM_MIN_DAYS}–${BORROW_TERM_MAX_DAYS} days out (through ${DATE_FORMATTER.format(calendarTo)}).`}
                      </p>
                    </PopoverContent>
                  </Popover>
                </div>
                {errors.termDays?.message ? (
                  <p role="alert" className="text-[13px] font-medium text-rose-400">
                    {errors.termDays.message}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col gap-4 border-t border-[var(--line)] pt-6 sm:flex-row sm:items-center sm:justify-between">
                <Button
                  className="h-11 rounded-full px-7"
                  disabled={
                    !wallet ||
                    overCap ||
                    noPositions ||
                    belowProtocolMin ||
                    underMinPrincipal ||
                    !isValid ||
                    createQuote.isPending ||
                    BigInt(principalAtomic) <= 0n
                  }
                  onClick={async () => {
                    if (!wallet) return;
                    track.quoteRequested({
                      principalUsdc: formatUSDC(principalAtomic, { decimals: 2 }),
                      termDays: Math.round(termSecs / 86400),
                      settlementAsset: 'USDC',
                    });
                    const freshPortfolio = await Portfolio.refreshPortfolio(getClient(), wallet);
                    queryClient.setQueryData(['portfolio', wallet], freshPortfolio);
                    if (!freshPortfolio.snapshotId) return;
                    /*
                     * maturityTs must satisfy BOTH server‑side
                     * (`quotes/service.go:146`) and on‑chain
                     * (`RelayLoanManager.sol:287-290`) gates:
                     *   policy.minLoanTermSeconds  <=  maturityTs - now  <=  policy.maxLoanTermSeconds
                     *
                     * `now` is the server's clock at request‑land time and the
                     * miner's `block.timestamp` at openLoan settle time — both
                     * later than `Date.now()`. Without a buffer, a freshly built
                     * `now + termDays*86400` slides under the lower bound for
                     * `termDays = BORROW_TERM_MIN_DAYS`, which is exactly the
                     * "1‑day loan rejected" bug.
                     *
                     * We add a 5‑minute floor buffer to absorb roundtrip latency
                     * AND the wallet‑sign + tx‑propagation window, and clamp
                     * against the chain ceiling minus the same buffer so a user
                     * picking BORROW_TERM_MAX_DAYS never crosses the upper
                     * bound either.
                     */
                    const TERM_SAFETY_BUFFER_SECONDS = 5 * 60;
                    const nowSec = Math.floor(Date.now() / 1000);
                    const floor =
                      nowSec + BORROW_TERM_MIN_DAYS * DAY_SECONDS + TERM_SAFETY_BUFFER_SECONDS;
                    const ceiling =
                      nowSec + BORROW_TERM_MAX_DAYS * DAY_SECONDS - TERM_SAFETY_BUFFER_SECONDS;
                    const desired = nowSec + termSecs + TERM_SAFETY_BUFFER_SECONDS;
                    const maturityTs = Math.max(floor, Math.min(desired, ceiling));
                    const result = await createQuote.mutateAsync({
                      borrowerAddress: wallet,
                      snapshotId: freshPortfolio.snapshotId,
                      principalAtomic,
                      maturityTs,
                    });
                    setQuote(result);
                    track.quoteReceived({
                      quoteId: result.quoteId,
                      feeUsdc: formatUSDC(result.feeAtomic, { decimals: 2 }),
                      policyVersion: result.policyVersion,
                    });
                  }}
                >
                  {createQuote.isPending ? (
                    <span className="inline-flex items-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
                      Quoting…
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      <FileSignature className="h-4 w-4" aria-hidden />
                      Get quote
                    </span>
                  )}
                </Button>
              </div>

              {createQuote.isError ? <BorrowActionError error={createQuote.error} /> : null}
            </CardContent>
          </Card>

          <Card className={surfacePremium}>
            <CardHeader className="border-b border-[var(--line)] py-4">
              <CardTitle className="flex items-center gap-2 text-base font-medium">
                Your quote
                <InfoTip label="Quote" content={BORROW_COPY.quote} />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 px-6 pb-6 pt-4">
              {quote ? (
                <>
                  <div className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_90%,transparent)] p-4">
                    <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                      You receive
                    </p>
                    <div className="mt-1 flex flex-wrap items-baseline gap-2">
                      <Money variant="stat" atomic={quote.principalAtomic} />
                      <span className="text-sm text-[var(--text-muted)]">
                        · due{' '}
                        {new Date(quote.maturityTs * 1000).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </span>
                    </div>
                  </div>
                  <Row
                    label="Origination fee"
                    value={<Money variant="stat" atomic={quote.feeAtomic} />}
                  />
                  <Row
                    label="Total to repay"
                    value={<Money variant="stat" atomic={quote.debtAtMaturityAtomic} />}
                  />
                  <Row
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        Collateral ratio
                        <button
                          type="button"
                          className="inline-flex rounded-md p-0.5 text-[var(--text-faint)] outline-none hover:text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40"
                          aria-label="About collateral ratio"
                          onClick={() => setLtvDialogOpen(true)}
                        >
                          <CircleHelp className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </span>
                    }
                    value={
                      <span className="tabular-nums">
                        {((quote.effectiveLtvBps ?? 0) / 100).toFixed(2)}%
                      </span>
                    }
                  />

                  <Collapsible
                    defaultOpen={false}
                    className="rounded-xl border border-[var(--line)]"
                  >
                    <CollapsibleTrigger className="rounded-none px-4 py-3 text-sm text-[var(--text-muted)] transition-colors hover:text-[var(--text)]">
                      Quote details
                    </CollapsibleTrigger>
                    <CollapsibleContent className="border-t border-[var(--line)] px-4 pb-3 pt-2">
                      <Row
                        label="Quote ID"
                        value={<span className="font-mono text-xs">{quote.quoteId}</span>}
                      />
                      <Row
                        label="Expires"
                        value={
                          <span className="font-mono text-xs text-[var(--text-muted)]">
                            {new Date(quote.expiresAt * 1000).toLocaleString()}
                          </span>
                        }
                      />
                      <Row
                        label="Snapshot"
                        value={
                          <span className="font-mono text-xs" title={BORROW_COPY.snapshot}>
                            {portfolio.data?.snapshotId?.slice(0, 8) ?? '—'}
                          </span>
                        }
                      />
                      <Row
                        label="Policy"
                        value={<span className="font-mono text-xs">{quote.policyVersion}</span>}
                      />
                    </CollapsibleContent>
                  </Collapsible>

                  {quote.ltvPerCondition && quote.ltvPerCondition.length > 0 ? (
                    <Collapsible className="rounded-xl border border-[var(--line)]">
                      <CollapsibleTrigger
                        showChevron={false}
                        className="rounded-none px-4 py-3 text-sm text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
                      >
                        Per-market breakdown ({quote.ltvPerCondition.length})
                        <Sparkles className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
                      </CollapsibleTrigger>
                      <CollapsibleContent className="border-t border-[var(--line)] px-4 pb-3 pt-2">
                        <ul className="space-y-1 text-xs">
                          {quote.ltvPerCondition.map((c) => (
                            <li
                              key={c.conditionId}
                              className="flex flex-wrap items-center justify-between gap-2 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] py-2 last:border-0"
                            >
                              <span
                                className="max-w-[55%] truncate font-mono text-[var(--text-faint)]"
                                title={c.conditionId}
                              >
                                {c.conditionId.slice(0, 14)}…
                              </span>
                              <span className="shrink-0 font-mono text-[var(--text)]">
                                {(c.floorLtvBps / 100).toFixed(1)}% /{' '}
                                {(c.riskLtvBps / 100).toFixed(1)}%
                              </span>
                            </li>
                          ))}
                        </ul>
                      </CollapsibleContent>
                    </Collapsible>
                  ) : null}

                  <div className="space-y-3 border-t border-[var(--line)] pt-5">
                    {submittedTx ? (
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                        className="space-y-4 rounded-xl border border-[color-mix(in_srgb,var(--green)_35%,var(--line))] bg-[color-mix(in_srgb,var(--green)_8%,var(--surface))] p-4"
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--green)_16%,var(--bg-elevated))] text-[var(--green)]"
                            aria-hidden
                          >
                            <CheckCircle2 className="h-5 w-5" strokeWidth={2} />
                          </div>
                          <div className="min-w-0 space-y-2">
                            <div>
                              <p className="text-sm font-medium text-[var(--text)]">
                                Loan confirmed
                              </p>
                              <p className="mt-0.5 text-sm text-[var(--text-muted)]">
                                USDC is on the way to your wallet.
                              </p>
                            </div>
                            <TxLink hash={submittedTx} variant="pill" label="View transaction" />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2 border-t border-[color-mix(in_srgb,var(--green)_18%,var(--line))] pt-3">
                          <Button asChild type="button" className="rounded-full">
                            <Link href="/loans">View loans</Link>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            className="rounded-full border border-[var(--line)]"
                            onClick={() => {
                              setQuote(null);
                              setSubmittedTx(null);
                            }}
                          >
                            New quote
                          </Button>
                        </div>
                      </motion.div>
                    ) : (
                      <Button
                        className="h-12 w-full rounded-full"
                        disabled={!wallet || openLoan.isPending}
                        onClick={async () => {
                          if (!wallet || !quote || !portfolio.data?.snapshotId) return;
                          const hadPriorLoans = (borrowerLoans.data?.loans.length ?? 0) > 0;
                          try {
                            let activeQuote = quote;
                            const nowSec = Math.floor(Date.now() / 1000);
                            // Mobile users often review the quote sheet for a while.
                            // Refresh automatically when TTL is almost gone so
                            // openLoan does not revert with QuoteExpired().
                            if (activeQuote.expiresAt - nowSec < 120) {
                              activeQuote = await createQuote.mutateAsync({
                                borrowerAddress: wallet,
                                snapshotId: portfolio.data.snapshotId,
                                principalAtomic: activeQuote.principalAtomic,
                                maturityTs: activeQuote.maturityTs,
                              });
                              setQuote(activeQuote);
                            }
                            const tx = await openLoan.mutateAsync({
                              quote: activeQuote,
                              borrower: wallet,
                              snapshotId: portfolio.data.snapshotId,
                            });
                            setSubmittedTx(tx);
                            if (shouldCelebrateFirstLoanOpen(wallet, hadPriorLoans)) {
                              setCelebrateFirstLoan(true);
                            }
                          } catch {
                            /* surfaced below */
                          }
                        }}
                      >
                        {openLoan.isPending ? 'Confirm in wallet…' : 'Confirm loan'}
                      </Button>
                    )}

                    {openLoan.error && !submittedTx ? (
                      <BorrowActionError error={openLoan.error} useOpenLoanCopy />
                    ) : null}
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] px-5 py-10 text-center">
                  <FileSignature
                    className="mx-auto mb-3 h-8 w-8 text-[var(--text-faint)]"
                    aria-hidden
                  />
                  <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                    Set amount and term, then tap{' '}
                    <span className="text-[var(--text)]">Get quote</span>. Review here before
                    confirming in your wallet.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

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
        </section>

        <Dialog open={ltvDialogOpen} onOpenChange={setLtvDialogOpen}>
          <DialogContent className="rounded-2xl border-[var(--line)] bg-[var(--bg-elevated)]">
            <DialogHeader>
              <DialogTitle>Collateral ratio</DialogTitle>
              <DialogDescription className="text-[15px] text-[var(--text-muted)]">
                {formatLtvExplanation(quote?.ltvExplanation)}
              </DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}

const BORROW_ERROR_CALLOUT =
  'rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-100';

function BorrowActionError({
  error,
  useOpenLoanCopy,
}: {
  error: unknown;
  useOpenLoanCopy?: boolean;
}) {
  const code = error instanceof RevalonAPIError ? error.code : '';
  const message = useOpenLoanCopy ? formatOpenLoanError(error) : toUserMessage(error);
  const needsInvite = code === 'borrower_not_allowlisted';

  return (
    <div className={BORROW_ERROR_CALLOUT} role="alert">
      <p className="leading-relaxed">{message}</p>
      {needsInvite ? (
        <Button variant="secondary" size="sm" className="mt-3 rounded-full" asChild>
          <Link href="/beta">Redeem invite at /beta</Link>
        </Button>
      ) : null}
    </div>
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div
      className={clsx(
        'flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-3 last:border-0',
      )}
    >
      <span className="text-sm text-[var(--text-muted)]">{label}</span>
      <span className="text-right text-[var(--text)]">{value}</span>
    </div>
  );
}
