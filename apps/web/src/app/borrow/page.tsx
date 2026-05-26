'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import clsx from 'clsx';
import { CircleHelp, FileSignature, Gauge, HandCoins, RefreshCw, Sparkles } from 'lucide-react';
import { usePortfolio } from '@/hooks/usePortfolio';
import { useCreateQuote, useLoans, useOpenLoan } from '@/hooks/useLoans';
import { usePoolStats } from '@/hooks/usePool';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { TxLink } from '@/components/TxLink';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { QuoteResponse } from '@revalon/types';
import { BorrowFormSchema, type BorrowFormValues, parseUSDC, formatUSDC } from '@revalon/types';
import { track } from '@/lib/analytics';
import { surfacePremium } from '@/lib/chrome';
import { configuredChainLabel } from '@/lib/network';
import { poolZoneLabel } from '@/lib/pool-footnotes';

const TERM_OPTIONS: ReadonlyArray<{ label: string; days: '7' | '14' | '30' | '60' }> = [
  { label: '7 days', days: '7' },
  { label: '14 days', days: '14' },
  { label: '30 days', days: '30' },
  { label: '60 days', days: '60' },
];

const DAY_SECONDS = 86_400;

export default function BorrowPage() {
  const wallet = useWalletAddress();
  const portfolio = usePortfolio(wallet);
  const pool = usePoolStats();
  const createQuote = useCreateQuote();
  const openLoan = useOpenLoan();
  const borrowerLoans = useLoans(wallet);
  const router = useRouter();

  const activeLoanCount = useMemo(
    () => (borrowerLoans.data?.loans ?? []).filter((l) => l.state === 'active').length,
    [borrowerLoans.data?.loans],
  );
  const firstActiveLoanId = useMemo(
    () => (borrowerLoans.data?.loans ?? []).find((l) => l.state === 'active')?.loanId,
    [borrowerLoans.data?.loans],
  );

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
  const termSecs = Number(termDays) * DAY_SECONDS;

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [submittedTx, setSubmittedTx] = useState<string | null>(null);
  const [ltvDialogOpen, setLtvDialogOpen] = useState(false);

  const borrowable = portfolio.data?.breakdown.borrowableNowAtomic ?? '0';
  const borrowableHuman = formatUSDC(borrowable, { decimals: 6 });

  const principalAtomic = useMemo(() => {
    try {
      return parseUSDC(principalInput || '0');
    } catch {
      return '0';
    }
  }, [principalInput]);

  const borrowableBig = BigInt(borrowable || '0');
  const principalBig = BigInt(principalAtomic);
  const noPositions = borrowableBig === 0n;
  const overCap = !noPositions && principalBig > borrowableBig;
  const principalError = errors.principal?.message;

  const utilPct = ((pool.data?.utilisationBps ?? 0) / 100).toFixed(1);
  const apyPct = ((pool.data?.apyBps ?? 0) / 100).toFixed(2);

  return (
    <div className="space-y-10 pb-20">
      <section className="reveal-section reveal-d-1 space-y-3">
        <p className="eyebrow">{configuredChainLabel()}</p>
        <h1 className="flex flex-wrap items-center gap-3 text-4xl font-semibold tracking-tight text-[var(--text)] md:text-5xl">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            <HandCoins className="h-6 w-6" strokeWidth={1.75} aria-hidden />
          </span>
          Borrow
        </h1>
        <p className="max-w-2xl text-[15px] leading-relaxed text-[var(--text-muted)]">
          Draw USDC against floor pairs without unwinding your thesis. Choose principal and term —
          we sign a single-use quote; you settle on-chain in one flow.
        </p>
      </section>

      {activeLoanCount > 0 ? (
        <section className="reveal-section reveal-d-2">
          <Card className={surfacePremium}>
            <CardContent className="space-y-3 px-6 py-5">
              <p className="text-sm font-medium text-[var(--text)]">
                You have {activeLoanCount} active loan{activeLoanCount === 1 ? '' : 's'}.
              </p>
              <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">
                Collateral is locked in the vault while the loan is open — your wallet borrow base
                shows zero until you repay. View loan details or repay to borrow again.
              </p>
              <div className="flex flex-wrap gap-2">
                {firstActiveLoanId ? (
                  <Button className="h-10 rounded-full px-6" asChild>
                    <Link href={`/loans/${firstActiveLoanId}`}>View loan & repay</Link>
                  </Button>
                ) : null}
                <Button variant="secondary" className="h-10 rounded-full px-6" asChild>
                  <Link href="/loans">All loans</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      ) : null}

      <section className="reveal-section reveal-d-2">
        <Card className={surfacePremium}>
          <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                <Gauge className="h-5 w-5" strokeWidth={1.75} aria-hidden />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="eyebrow">Pool liquidity</p>
                <p className="text-sm text-[var(--text-muted)]">
                  Live lending pool snapshot — same feed as Portfolio.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-6 sm:justify-end">
              <div>
                <p className="eyebrow">Utilisation</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--green)]">
                  {utilPct}%
                </p>
              </div>
              <div>
                <p className="eyebrow">Lender APY</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-[var(--green)]">
                  {apyPct}%
                </p>
              </div>
              <div>
                <p className="eyebrow">Zone</p>
                <div className="mt-1">
                  <Badge
                    variant="default"
                    className="rounded-full border-[var(--line)] bg-[var(--surface)] font-mono text-[11px]"
                  >
                    {poolZoneLabel(pool.data?.zone)}
                  </Badge>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </section>

      <div className="reveal-section reveal-d-3 grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <Card className={surfacePremium}>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Loan parameters</CardTitle>
            {portfolio.isFetching && !portfolio.isPending ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-faint)]">
                <RefreshCw className="h-3 w-3 animate-spin" aria-hidden />
                Updating borrow base…
              </span>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-6 px-6 pb-6 pt-0">
            <div className="space-y-2">
              <Label htmlFor="borrow-principal" className="eyebrow">
                Principal (USDC)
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
                    setValue('principal', formatUSDC(borrowable, { decimals: 6, commas: false }), {
                      shouldValidate: true,
                      shouldDirty: true,
                    })
                  }
                >
                  Max
                </Button>
              </div>
              <p id="borrow-principal-hint" className="text-[13px] text-[var(--text-muted)]">
                Max borrowable{' '}
                <span className="font-mono text-[var(--text)]">{borrowableHuman} USDC</span>
                {overCap ? (
                  <span className="ml-2 text-rose-400">Exceeds your borrow base.</span>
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
                  No eligible positions yet.{' '}
                  <Link
                    href="/faucet"
                    className="font-medium text-[var(--text)] underline-offset-4 hover:underline"
                  >
                    Mint test markets from the faucet
                  </Link>{' '}
                  and refresh your portfolio.
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <Label htmlFor="borrow-term" className="eyebrow">
                Term
              </Label>
              <Select
                value={termDays}
                onValueChange={(v) =>
                  setValue('termDays', v as BorrowFormValues['termDays'], {
                    shouldValidate: true,
                    shouldDirty: true,
                  })
                }
              >
                <SelectTrigger id="borrow-term" className="h-11 max-w-xs rounded-xl">
                  <SelectValue placeholder="Select term" />
                </SelectTrigger>
                <SelectContent>
                  {TERM_OPTIONS.map((t) => (
                    <SelectItem key={t.days} value={t.days}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-4 border-t border-[var(--line)] pt-6 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-[var(--text-muted)]">
                Active snapshot{' '}
                <span className="font-mono text-[13px] text-[var(--text)]">
                  {portfolio.data?.snapshotId
                    ? portfolio.data.snapshotId.slice(0, 8)
                    : '— refresh portfolio —'}
                </span>
              </p>
              <Button
                className="h-11 rounded-full px-7"
                disabled={
                  !wallet ||
                  !portfolio.data?.snapshotId ||
                  overCap ||
                  noPositions ||
                  !isValid ||
                  createQuote.isPending ||
                  BigInt(principalAtomic) <= 0n
                }
                onClick={async () => {
                  if (!wallet || !portfolio.data?.snapshotId) return;
                  track.quoteRequested({
                    principalUsdc: formatUSDC(principalAtomic, { decimals: 2 }),
                    termDays: Math.round(termSecs / 86400),
                    settlementAsset: 'USDC',
                  });
                  const result = await createQuote.mutateAsync({
                    borrowerAddress: wallet,
                    snapshotId: portfolio.data.snapshotId,
                    principalAtomic,
                    maturityTs: Math.floor(Date.now() / 1000) + termSecs,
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
                    Get signed quote
                  </span>
                )}
              </Button>
            </div>

            {createQuote.isError ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
                {(createQuote.error as Error).message}
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className={surfacePremium}>
          <CardHeader className="pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Quote summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 px-6 pb-6 pt-0">
            {quote ? (
              <>
                <div className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_90%,transparent)] p-4 shadow-[inset_0_1px_0_0_var(--portfolio-inset)]">
                  <p className="eyebrow">Principal + term</p>
                  <div className="mt-2 flex flex-wrap items-baseline gap-2">
                    <Money variant="display" atomic={quote.principalAtomic} />
                    <span className="text-sm text-[var(--text-muted)]">
                      · {Math.round(termSecs / 86400)}-day term
                    </span>
                  </div>
                </div>
                <Row
                  label="Quote ID"
                  value={<span className="font-mono text-xs">{quote.quoteId}</span>}
                />
                <Row label="Origination fee" value={<Money atomic={quote.feeAtomic} />} />
                <Row
                  label="Debt at maturity"
                  value={<Money atomic={quote.debtAtMaturityAtomic} />}
                />
                <Row
                  label="Maturity"
                  value={
                    <span className="font-mono text-sm">
                      {new Date(quote.maturityTs * 1000).toLocaleString()}
                    </span>
                  }
                />
                <Row
                  label="Expires"
                  value={
                    <span className="font-mono text-sm text-[var(--gold)]">
                      {new Date(quote.expiresAt * 1000).toLocaleString()}
                    </span>
                  }
                />
                <Row
                  label="Policy version"
                  value={<span className="font-mono">{quote.policyVersion}</span>}
                />
                <Row
                  label="Settlement"
                  value={<span className="font-mono">{quote.settlementAsset}</span>}
                />
                <Row label="Borrow base" value={<Money atomic={quote.borrowBaseAtomic ?? '0'} />} />
                <Row
                  label={
                    <span className="inline-flex items-center gap-1.5">
                      Floor LTV
                      <button
                        type="button"
                        className="inline-flex rounded-md p-0.5 text-[var(--text-faint)] outline-none hover:text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40"
                        aria-label="About floor LTV"
                        onClick={() => setLtvDialogOpen(true)}
                      >
                        <CircleHelp className="h-4 w-4" aria-hidden />
                      </button>
                    </span>
                  }
                  value={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <span className="font-mono">
                        {((quote.effectiveLtvBps ?? 0) / 100).toFixed(2)}%
                      </span>
                      <Badge
                        variant="default"
                        className="rounded-full border-[var(--line)] bg-[var(--surface)] text-[10px] font-medium"
                      >
                        Dynamic
                      </Badge>
                    </span>
                  }
                />
                {quote.ltvPerCondition && quote.ltvPerCondition.length > 0 ? (
                  <Collapsible className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] px-4 py-3">
                    <CollapsibleTrigger className="flex w-full items-center justify-between px-0 py-1 text-left text-sm font-medium text-[var(--text-muted)] hover:bg-transparent hover:text-[var(--text)]">
                      Per-condition breakdown ({quote.ltvPerCondition.length})
                      <Sparkles className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="mt-3 space-y-1 border-t border-[var(--line)] pt-3 text-xs">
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
                            <span className="shrink-0 text-[10px] uppercase tracking-wide text-[var(--text-faint)]">
                              {c.fallbackUsed ? (
                                <span className="text-amber-400">fallback</span>
                              ) : c.hardCapApplied ? (
                                <span className="text-rose-400">capped</span>
                              ) : (
                                <span>live</span>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}

                <div className="space-y-3 border-t border-[var(--line)] pt-5">
                  {submittedTx ? (
                    <div className="space-y-3 rounded-xl border border-[color-mix(in_srgb,var(--green)_35%,var(--line))] bg-[color-mix(in_srgb,var(--green)_8%,var(--surface))] p-4 text-sm">
                      <div className="flex flex-wrap items-center gap-3 text-[var(--text)]">
                        <span>Loan submitted on-chain.</span>
                        <TxLink hash={submittedTx} variant="pill" label="Polygonscan" />
                      </div>
                      <p className="text-xs text-[var(--text-muted)]">
                        Reconciler ingests <span className="font-mono">LoanOpened</span> within a
                        few blocks — it will appear under{' '}
                        <Link
                          href="/loans"
                          className="font-medium underline-offset-4 hover:underline"
                        >
                          Your loans
                        </Link>
                        .
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          className="rounded-full"
                          onClick={() => router.push('/loans')}
                        >
                          View loans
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
                    </div>
                  ) : (
                    <Button
                      className="h-12 w-full rounded-full"
                      disabled={!wallet || openLoan.isPending}
                      onClick={async () => {
                        if (!wallet || !quote) return;
                        try {
                          const tx = await openLoan.mutateAsync({ quote, borrower: wallet });
                          setSubmittedTx(tx);
                        } catch {
                          /* surfaced below */
                        }
                      }}
                    >
                      {openLoan.isPending ? 'Awaiting wallet…' : 'Submit on-chain (openLoan)'}
                    </Button>
                  )}

                  {openLoan.error && !submittedTx ? (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-sm text-rose-200">
                      {openLoan.error instanceof Error ? openLoan.error.message : 'Unknown error'}
                    </div>
                  ) : null}

                  {!submittedTx ? (
                    <p className="text-xs leading-relaxed text-[var(--text-faint)]">
                      One-time vault approval (if needed), then{' '}
                      <span className="font-mono">RelayLoanManager.openLoan</span> verifies the
                      EIP-712 signature, pulls collateral, and credits settlement asset to your
                      wallet.
                    </p>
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
                  Quotes are signed by the policy signer (KMS in production). Each quote binds your
                  snapshot, principal, fee, and maturity into a single-use EIP-712 message.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={ltvDialogOpen} onOpenChange={setLtvDialogOpen}>
        <DialogContent className="rounded-2xl border-[var(--line)] bg-[var(--bg-elevated)]">
          <DialogHeader>
            <DialogTitle>Dynamic floor LTV</DialogTitle>
            <DialogDescription className="text-[15px] text-[var(--text-muted)]">
              {quote?.ltvExplanation ||
                'Floor and risk LTV are recomputed per condition from live market features (Predexy-backed dynamic engine).'}
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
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
