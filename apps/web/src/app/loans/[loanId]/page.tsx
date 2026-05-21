'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ScrollText } from 'lucide-react';
import { useLoan, useLoanDrift, useRepayPreview, useRecordRepaySubmission } from '@/hooks/useLoans';
import { Money } from '@/components/Money';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { HexDisplay, isHexIdentifier } from '@/components/HexDisplay';
import { TxLink } from '@/components/TxLink';
import { surfacePremium } from '@/lib/chrome';
import { configuredChainLabel } from '@/lib/network';
import type { LoanState } from '@revalon/types';

export default function LoanDetailPage() {
  const params = useParams<{ loanId: string }>();
  const loanId = params.loanId;
  const loan = useLoan(loanId);
  const drift = useLoanDrift(loanId);
  const preview = useRepayPreview(loanId);
  const recordRepay = useRecordRepaySubmission();

  if (loan.isLoading) {
    return (
      <div className="mx-auto max-w-lg pb-20">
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
      <div className="mx-auto max-w-lg pb-20">
        <Card className={surfacePremium}>
          <CardContent className="p-8 text-sm text-rose-300">
            Failed to load loan: {(loan.error as Error)?.message}
          </CardContent>
        </Card>
      </div>
    );
  }

  const l = loan.data;

  return (
    <div className="space-y-10 pb-20">
      <section className="reveal-section reveal-d-1 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-3">
          <p className="eyebrow">{configuredChainLabel()}</p>
          <h1 className="flex flex-wrap items-center gap-3 text-4xl font-semibold tracking-tight text-[var(--text)] md:text-5xl">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
              <ScrollText className="h-6 w-6" strokeWidth={1.75} aria-hidden />
            </span>
            Loan detail
          </h1>
          <HexDisplay value={l.loanId} head={10} tail={8} className="text-[var(--text-faint)]" />
          <Button variant="ghost" className="h-9 w-fit rounded-full px-4 text-sm" asChild>
            <Link href="/loans">← All loans</Link>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {drift.data?.states?.map((s) => (
            <DriftBadge key={`${s.loanId}-${s.conditionId}`} level={s.alertLevel} />
          ))}
          <StateBadge state={l.state} />
        </div>
      </section>

      {drift.data?.states?.some((s) => s.alertLevel !== 'none') ? (
        <Card className={`reveal-section reveal-d-2 ${surfacePremium}`}>
          <CardHeader className="border-b border-[var(--line)] pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Drift monitor</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 px-6 pb-6 pt-4">
            {drift.data.states
              .filter((s) => s.alertLevel !== 'none')
              .map((s) => (
                <DriftDetail key={s.conditionId} state={s} />
              ))}
          </CardContent>
        </Card>
      ) : null}

      <section className="reveal-section reveal-d-2 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Stat label="Principal" value={<Money variant="display" atomic={l.principalAtomic} />} />
        <Stat
          label="Outstanding"
          value={<Money variant="display" atomic={l.outstandingDebtAtomic} />}
        />
        <Stat label="Fee" value={<Money variant="display" atomic={l.feeAtomic} />} />
        <Stat
          label="Health factor"
          value={
            <span className="font-mono text-[clamp(1.1rem,2vw,1.5rem)] font-semibold">
              {l.healthFactor}
            </span>
          }
        />
      </section>

      <section className="reveal-section reveal-d-3 grid gap-5 lg:grid-cols-2">
        <Card className={surfacePremium}>
          <CardHeader className="border-b border-[var(--line)] pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Repayment</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 px-6 pb-6 pt-4">
            {preview.data ? (
              <>
                <Row
                  label="Outstanding debt"
                  value={<Money atomic={preview.data.outstandingDebtAtomic} />}
                />
                <Row label="Ops fee" value={<Money atomic={preview.data.opsFeeAtomic} />} />
                <Row
                  label="Total to repay"
                  value={<Money atomic={preview.data.totalRepayAtomic} />}
                />
                <Row
                  label="Required allowance"
                  value={<Money atomic={preview.data.requiredAllowanceAtomic} />}
                />
              </>
            ) : (
              <p className="text-sm text-[var(--text-muted)]">Loading preview…</p>
            )}
            <Button
              className="h-11 w-full rounded-full"
              disabled={l.state !== 'active' || recordRepay.isPending}
              onClick={() => {
                recordRepay.mutate({
                  loanId: l.loanId,
                  txHash: '0x' + 'pending_repay'.padEnd(64, '0'),
                });
              }}
            >
              Submit repayment (record tx)
            </Button>
            <p className="text-xs leading-relaxed text-[var(--text-faint)]">
              Production path: <span className="font-mono">RelayLoanManager.repayFullAndClose</span>{' '}
              via wagmi, then register the tx with the API. v1 stub records intent only.
            </p>
          </CardContent>
        </Card>

        <Card className={surfacePremium}>
          <CardHeader className="border-b border-[var(--line)] pb-4">
            <CardTitle className="text-lg font-semibold tracking-tight">Collateral</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 px-6 pb-6 pt-4">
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
                      <p className="text-sm font-medium leading-snug text-[var(--text)]">{title}</p>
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

      <Card className={`reveal-section reveal-d-4 ${surfacePremium}`}>
        <CardHeader className="border-b border-[var(--line)] pb-4">
          <CardTitle className="text-lg font-semibold tracking-tight">
            Audit & chain trail
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 px-6 pb-6 pt-4 md:grid-cols-2">
          <Row
            label="Opened tx"
            value={l.openedTxHash ? <TxLink hash={l.openedTxHash} className="text-[13px]" /> : '—'}
          />
          <Row
            label="Closed tx"
            value={l.closedTxHash ? <TxLink hash={l.closedTxHash} className="text-[13px]" /> : '—'}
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
        </CardContent>
      </Card>
    </div>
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

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-6">
        <p className="eyebrow">{label}</p>
        <div className="mt-3">{value}</div>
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
