'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { ArrowLeft, ChevronDown, Clock, AlertTriangle } from 'lucide-react';
import { useLoan, useLoanDrift, useRepayPreview } from '@/hooks/useLoans';
import { Money } from '@/components/Money';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { InfoTip } from '@/components/layout/InfoTip';
import { ChainBadge } from '@/components/layout/ChainBadge';
import { TooltipProvider } from '@/components/ui/tooltip';
import { HexDisplay, isHexIdentifier } from '@/components/HexDisplay';
import { TxLink } from '@/components/TxLink';
// Lazy-load the modal — it pulls in the full repay state machine + wagmi
// write contract hooks, which we don't want to ship eagerly to every loan
// detail page load.
const RepayLoanModal = dynamic(
  () => import('@/components/RepayLoanModal').then((m) => m.RepayLoanModal),
  { ssr: false },
);
import { healthColor } from '@/lib/health-color';
import { surfacePremium } from '@/lib/chrome';
import { toUserMessage } from '@/lib/api-errors';
import type { Loan, LoanState, RepayPreview } from '@revalon/types';

const DETAIL_COPY = {
  totalRepay: 'What you pay to close this loan — outstanding debt plus the operations fee.',
  health:
    'Above 1.0 is healthy. As it nears 1.0, collateral value is close to what you owe and the loan risks liquidation.',
  outstanding: 'Amount still owed on the loan, including accrued fees.',
  collateral: 'The YES/NO shares locked in the vault backing this loan.',
} as const;

export default function LoanDetailPage() {
  const params = useParams<{ loanId: string }>();
  const loanId = params.loanId;
  const loan = useLoan(loanId);
  const drift = useLoanDrift(loanId);
  const preview = useRepayPreview(loanId);
  const [repayOpen, setRepayOpen] = useState(false);

  if (loan.isLoading) {
    return (
      <div className="mx-auto max-w-lg">
        <Card className={surfacePremium}>
          <CardContent className="p-12 text-center text-sm text-[var(--text-muted)]">
            Loading loan…
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loan.error || !loan.data) {
    return (
      <div className="mx-auto max-w-lg">
        <Card className={surfacePremium}>
          <CardContent className="p-8 text-sm text-rose-300">
            {loan.error ? toUserMessage(loan.error) : 'This loan could not be found.'}
          </CardContent>
        </Card>
      </div>
    );
  }

  const l = loan.data;
  const isOpen = l.state === 'active' || l.state === 'overdue';

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-6">
        <header className="reveal-section reveal-d-1 space-y-3">
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 h-8 rounded-full px-3 text-[var(--text-muted)]"
            asChild
          >
            <Link href="/loans">
              <ArrowLeft className="mr-1 h-4 w-4" aria-hidden />
              All loans
            </Link>
          </Button>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
                Loan
              </h1>
              <HexDisplay
                value={l.loanId}
                head={8}
                tail={6}
                className="text-[13px] text-[var(--text-faint)]"
              />
              <ChainBadge />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {drift.data?.states?.map((s) => (
                <DriftBadge key={`${s.loanId}-${s.conditionId}`} level={s.alertLevel} />
              ))}
              <StateBadge state={l.state} />
            </div>
          </div>
        </header>

        <GraceCountdownBanner loan={l} preview={preview.data} />
        <LiquidationOutcomePanel loan={l} />

        {/* Hero — what you owe + repay action */}
        <section className="reveal-section reveal-d-2">
          <Card className={surfacePremium}>
            <CardContent className="flex flex-col gap-5 p-6 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0 space-y-1">
                <p className="flex items-center gap-1 text-sm text-[var(--text-muted)]">
                  {isOpen ? 'Total to repay' : 'Outstanding'}
                  <InfoTip label="Total to repay" content={DETAIL_COPY.totalRepay} />
                </p>
                <Money
                  variant="display"
                  atomic={preview.data?.totalRepayAtomic ?? l.outstandingDebtAtomic}
                />
                <p className="text-xs text-[var(--text-faint)]">
                  Due{' '}
                  {new Date(l.maturityTs * 1000).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </p>
              </div>
              {isOpen ? (
                <Button
                  className="h-11 rounded-full px-7"
                  disabled={!preview.data?.repayable}
                  onClick={() => setRepayOpen(true)}
                >
                  {preview.data?.repayable
                    ? 'Repay loan'
                    : (preview.data?.blockedReason ?? 'Not repayable')}
                </Button>
              ) : null}
            </CardContent>
          </Card>
        </section>

        {/* Snapshot metrics */}
        <section className="reveal-section reveal-d-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Principal" value={<Money variant="stat" atomic={l.principalAtomic} />} />
          <StatTile
            label="Outstanding"
            tip={DETAIL_COPY.outstanding}
            value={<Money variant="stat" atomic={l.outstandingDebtAtomic} />}
          />
          <StatTile label="Fee" value={<Money variant="stat" atomic={l.feeAtomic} />} />
          <StatTile
            label="Health"
            tip={DETAIL_COPY.health}
            value={
              <span className={`text-base font-medium tabular-nums ${healthColor(l.healthFactor)}`}>
                {l.healthFactor}
              </span>
            }
          />
        </section>

        {drift.data?.states?.some((s) => s.alertLevel !== 'none') ? (
          <Card className={`reveal-section reveal-d-3 ${surfacePremium}`}>
            <CardHeader className="border-b border-[var(--line)] py-4">
              <CardTitle className="text-base font-medium">Drift monitor</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 px-5 pb-5 pt-4">
              {drift.data.states
                .filter((s) => s.alertLevel !== 'none')
                .map((s) => (
                  <DriftDetail key={s.conditionId} state={s} />
                ))}
            </CardContent>
          </Card>
        ) : null}

        {/* Repayment detail + collateral */}
        <section className="reveal-section reveal-d-3 grid gap-4 lg:grid-cols-2">
          <Card className={surfacePremium}>
            <CardHeader className="border-b border-[var(--line)] py-4">
              <CardTitle className="text-base font-medium">Repayment</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 px-5 pb-5 pt-2">
              {preview.data ? (
                <>
                  <Row
                    label="Outstanding debt"
                    value={<Money variant="stat" atomic={preview.data.outstandingDebtAtomic} />}
                  />
                  <Row
                    label="Ops fee"
                    value={<Money variant="stat" atomic={preview.data.opsFeeAtomic} />}
                  />
                  <Row
                    label="Total to repay"
                    value={<Money variant="stat" atomic={preview.data.totalRepayAtomic} />}
                  />
                  <Row
                    label="Your wallet USDC"
                    value={<Money variant="stat" atomic={preview.data.borrowerBalanceAtomic} />}
                  />
                </>
              ) : (
                <p className="py-3 text-sm text-[var(--text-muted)]">Loading preview…</p>
              )}
              {isOpen ? (
                <div className="pt-4">
                  <Button
                    className="h-11 w-full rounded-full"
                    disabled={!preview.data?.repayable}
                    onClick={() => setRepayOpen(true)}
                  >
                    {preview.data?.repayable
                      ? 'Repay loan'
                      : (preview.data?.blockedReason ?? 'Not repayable')}
                  </Button>
                  <p className="mt-3 text-xs leading-relaxed text-[var(--text-faint)]">
                    Approval (if needed) is bundled. Your collateral is released back to your wallet
                    in the same transaction.
                  </p>
                </div>
              ) : null}
              <RepayLoanModal loanId={l.loanId} open={repayOpen} onOpenChange={setRepayOpen} />
            </CardContent>
          </Card>

          <Card className={surfacePremium}>
            <CardHeader className="border-b border-[var(--line)] py-4">
              <CardTitle className="flex items-center gap-2 text-base font-medium">
                Collateral
                <InfoTip label="Collateral" content={DETAIL_COPY.collateral} />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 px-5 pb-5 pt-4">
              {l.collateral?.length ? (
                l.collateral.map((c, i) => {
                  const title = c.marketTitle?.trim();
                  const showTitle = !!title && !isHexIdentifier(title);
                  return (
                    <div
                      key={c.conditionId || i}
                      className="border-b border-[var(--line)] pb-4 last:border-0 last:pb-0"
                    >
                      {showTitle ? (
                        <p className="text-sm font-medium leading-snug text-[var(--text)]">
                          {title}
                        </p>
                      ) : null}
                      <HexDisplay
                        value={c.conditionId}
                        head={8}
                        tail={6}
                        className={showTitle ? 'mt-1' : undefined}
                      />
                      <div className="mt-3 grid grid-cols-2 gap-2 text-sm text-[var(--text-muted)]">
                        <div>
                          YES: <Money atomic={c.yesQtyAtomic} symbol="" decimals={2} />
                        </div>
                        <div>
                          NO: <Money atomic={c.noQtyAtomic} symbol="" decimals={2} />
                        </div>
                        <div>
                          Floor: <Money atomic={c.floorPairsAtomic} symbol="" decimals={2} />
                        </div>
                        <div>
                          Residual: <Money atomic={c.residualAtomic} symbol="" decimals={2} />
                        </div>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-sm text-[var(--text-muted)]">No collateral materialised yet.</p>
              )}
            </CardContent>
          </Card>
        </section>

        {/* Audit & chain trail — technical, collapsed by default */}
        <Collapsible
          defaultOpen={false}
          className={`reveal-section reveal-d-4 ${surfacePremium} rounded-2xl`}
        >
          <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_40%,transparent)]">
            <span className="text-sm font-medium text-[var(--text-muted)]">
              Audit & chain trail
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-faint)] transition-transform [[data-state=open]_&]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="grid gap-3 border-t border-[var(--line)] px-5 pb-5 pt-4 md:grid-cols-2">
              <Row
                label="Opened tx"
                value={
                  l.openedTxHash ? <TxLink hash={l.openedTxHash} className="text-[13px]" /> : '—'
                }
              />
              <Row
                label="Closed tx"
                value={
                  l.closedTxHash ? <TxLink hash={l.closedTxHash} className="text-[13px]" /> : '—'
                }
              />
              <Row label="Maturity" value={new Date(l.maturityTs * 1000).toLocaleString()} />
              <Row
                label="Closed at"
                value={l.closedAt ? new Date(l.closedAt * 1000).toLocaleString() : '—'}
              />
              <Row
                label="Policy version"
                value={<span className="font-mono">{l.policyVersion}</span>}
              />
              <Row
                label="Collateral hash"
                value={<HexDisplay value={l.collateralHash} head={8} tail={8} />}
              />
            </div>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </TooltipProvider>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b border-[var(--line)] py-3 last:border-0 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-sm text-[var(--text-muted)]">{label}</span>
      <span className="text-right text-[var(--text)]">{value}</span>
    </div>
  );
}

function StatTile({ label, tip, value }: { label: string; tip?: string; value: ReactNode }) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-4">
        <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
          {label}
          {tip ? <InfoTip label={label} content={tip} /> : null}
        </p>
        <div className="mt-1.5 tabular-nums">{value}</div>
      </CardContent>
    </Card>
  );
}

function StateBadge({ state }: { state: LoanState }) {
  switch (state) {
    case 'closed_repaid':
      return (
        <Badge variant="success" className="rounded-full">
          Repaid
        </Badge>
      );
    case 'closed_liquidated':
      return (
        <Badge className="rounded-full border-rose-500/40 bg-rose-500/15 text-rose-100">
          Liquidated
        </Badge>
      );
    case 'closed_bad_debt':
      return (
        <Badge className="rounded-full border-rose-700/50 bg-rose-700/20 text-rose-100">
          Bad debt
        </Badge>
      );
    case 'overdue':
      return (
        <Badge className="rounded-full border-amber-500/40 bg-amber-500/15 text-amber-100">
          Overdue · grace
        </Badge>
      );
    case 'liquidation_pending':
    case 'liquidation_planned':
      return (
        <Badge variant="warning" className="rounded-full">
          Liquidating
        </Badge>
      );
    case 'pending':
      return (
        <Badge variant="warning" className="rounded-full">
          Pending
        </Badge>
      );
    default:
      return (
        <Badge variant="default" className="rounded-full">
          Active
        </Badge>
      );
  }
}

// GraceCountdownBanner — shows a prominent banner whenever the loan is in (or
// approaching) the grace window. Lives outside the repay card so the borrower
// sees it on first glance even while scrolling collateral.
function GraceCountdownBanner({ loan, preview }: { loan: Loan; preview?: RepayPreview }) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  if (
    loan.state === 'closed_repaid' ||
    loan.state === 'closed_liquidated' ||
    loan.state === 'closed_bad_debt'
  ) {
    return null;
  }

  const graceEnd = preview?.gracePeriodEndsAt ?? loan.gracePeriodEndsAt;
  if (!graceEnd) return null;

  const remaining = graceEnd - now;
  const inGrace = loan.state === 'overdue' && remaining > 0;
  const expired = remaining <= 0 && loan.state === 'overdue';
  const upcoming = loan.state === 'active' && now >= loan.maturityTs && remaining > 0;

  if (!(inGrace || expired || upcoming)) return null;

  if (expired) {
    return (
      <section className="reveal-section reveal-d-2 rounded-2xl border border-rose-300 bg-rose-50 p-5">
        <div className="flex items-start gap-3 text-sm text-rose-900">
          <AlertTriangle className="mt-0.5 h-5 w-5" />
          <div>
            <p className="font-medium">Grace window expired</p>
            <p className="mt-1 text-rose-800">
              The keeper will trigger liquidation in the next polling cycle. Repayment is no longer
              accepted on-chain.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const tone = inGrace ? 'amber' : 'orange';
  const palette =
    tone === 'amber'
      ? 'border-amber-300 bg-amber-50 text-amber-900'
      : 'border-orange-300 bg-orange-50 text-orange-900';
  return (
    <section className={`reveal-section reveal-d-2 rounded-2xl border p-5 ${palette}`}>
      <div className="flex items-start gap-3 text-sm">
        <Clock className="mt-0.5 h-5 w-5" />
        <div>
          <p className="font-medium">{inGrace ? 'Grace period active' : 'Maturity reached'}</p>
          <p className="mt-1 leading-relaxed">
            {inGrace
              ? 'Repay penalty-free before the timer hits zero. After that, liquidation is automatic.'
              : 'You are inside the grace window — repay before it closes to avoid liquidation.'}
          </p>
          <p className="mt-2 font-mono text-2xl">{formatCountdown(remaining)}</p>
        </div>
      </div>
    </section>
  );
}

function formatCountdown(secs: number) {
  if (secs <= 0) return '0s';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

// LiquidationOutcomePanel — shown once the loan has been closed by the
// executor. Renders the recovery + ops fee + surplus + haircut breakdown the
// reconciler captured from LoanClosedByLiquidation.
function LiquidationOutcomePanel({ loan }: { loan: Loan }) {
  if (loan.state !== 'closed_liquidated' && loan.state !== 'closed_bad_debt') return null;
  const recovered = loan.recoveredUsdcAtomic ?? '0';
  const opsFee = loan.opsFeeAtomic ?? '0';
  const surplus = loan.surplusReturnedAtomic ?? '0';
  const haircut = loan.lenderHaircutAtomic ?? '0';
  const reserve = loan.reserveDrawnAtomic ?? '0';
  return (
    <section
      className={`reveal-section reveal-d-2 rounded-2xl border p-5 ${
        loan.badDebt
          ? 'border-rose-700/40 bg-rose-700/10 text-rose-100'
          : 'border-emerald-500/30 bg-emerald-500/8 text-emerald-100'
      }`}
    >
      <p className="text-sm font-medium">
        {loan.badDebt ? 'Liquidated · with shortfall' : 'Liquidated · settled in full'}
      </p>
      <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
        <Outcome label="Recovered" atomic={recovered} />
        <Outcome label="Ops fee" atomic={opsFee} />
        <Outcome label="Surplus to you" atomic={surplus} />
        <Outcome label="Lender haircut" atomic={haircut} />
        <Outcome label="Reserve drawn" atomic={reserve} />
      </div>
    </section>
  );
}

function Outcome({ label, atomic }: { label: string; atomic: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider opacity-70">{label}</p>
      <p className="mt-1 font-mono text-base">
        <Money atomic={atomic} />
      </p>
    </div>
  );
}

function DriftBadge({ level }: { level: 'none' | 'yellow' | 'orange' | 'red' }) {
  const styles: Record<string, string> = {
    none: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
    yellow: 'border-amber-500/35 bg-amber-500/10 text-amber-100',
    orange: 'border-orange-500/35 bg-orange-500/10 text-orange-100',
    red: 'border-rose-500/40 bg-rose-500/15 text-rose-100',
  };
  const label: Record<string, string> = {
    none: 'Stable',
    yellow: 'Drifting',
    orange: 'Alert',
    red: 'Margin call',
  };
  return (
    <Badge
      className={`rounded-full ${styles[level] ?? 'border-[var(--line)] bg-[var(--surface)]'}`}
    >
      ● {label[level] ?? level}
    </Badge>
  );
}

function DriftDetail({
  state,
}: {
  state: {
    conditionId: string;
    alertLevel: 'none' | 'yellow' | 'orange' | 'red';
    absoluteDriftBps: number;
    direction: string;
    velocityBpsPerHour: string;
    residualValuePct: string;
    volumeDecayPct: string;
    xplatformDeltaBps: number;
    baselineImpliedProb: string;
    currentImpliedProb: string;
    lastCheckedAt: string;
  };
}) {
  const residualPct = Math.max(0, Math.min(1, Number(state.residualValuePct))) * 100;
  const colour =
    state.alertLevel === 'red'
      ? 'bg-pink-500'
      : state.alertLevel === 'orange'
        ? 'bg-orange-400'
        : 'bg-amber-300';
  return (
    <div className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <HexDisplay value={state.conditionId} head={8} tail={6} copy={false} />
        <DriftBadge level={state.alertLevel} />
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>Residual value</span>
          <span className="font-mono">{residualPct.toFixed(1)}% of original</span>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)]">
          <div
            className={`h-full rounded-full ${colour}`}
            style={{ width: `${100 - residualPct}%` }}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
        <Metric label="Absolute drift" value={`${(state.absoluteDriftBps / 100).toFixed(2)}%`} />
        <Metric label="Velocity" value={`${Number(state.velocityBpsPerHour).toFixed(0)} bps/hr`} />
        <Metric
          label="Volume decay"
          value={`${(Number(state.volumeDecayPct) * 100).toFixed(1)}%`}
        />
        <Metric label="X-platform Δ" value={`${state.xplatformDeltaBps} bps`} />
      </div>
      <div className="text-xs text-[var(--text-faint)]">
        Baseline {Number(state.baselineImpliedProb).toFixed(2)} → current{' '}
        {Number(state.currentImpliedProb).toFixed(2)} · last checked{' '}
        {new Date(state.lastCheckedAt).toLocaleTimeString()}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wider text-[var(--text-faint)]">{label}</div>
      <div className="mt-1 font-mono text-[var(--text)]">{value}</div>
    </div>
  );
}
