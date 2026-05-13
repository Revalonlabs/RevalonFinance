'use client';

import { useParams } from 'next/navigation';
import { useLoan, useLoanDrift, useRepayPreview, useRecordRepaySubmission } from '@/hooks/useLoans';
import { Money } from '@/components/Money';
import { Button } from '@/components/ui/button';
import { ScrollText } from 'lucide-react';

export default function LoanDetailPage() {
  const params = useParams<{ loanId: string }>();
  const loanId = params.loanId;
  const loan = useLoan(loanId);
  const drift = useLoanDrift(loanId);
  const preview = useRepayPreview(loanId);
  const recordRepay = useRecordRepaySubmission();

  if (loan.isLoading) return <div className="text-revalon-300/70">Loading…</div>;
  if (loan.error || !loan.data)
    return (
      <div className="text-pink-400">Failed to load loan: {(loan.error as Error)?.message}</div>
    );

  const l = loan.data;

  return (
    <div className="space-y-8">
      <header className="flex items-center justify-between flex-wrap gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
            <ScrollText className="h-8 w-8 shrink-0 text-[var(--text-muted)]" aria-hidden />
            Loan
          </h1>
          <p className="mono text-revalon-300/80 mt-1">{l.loanId}</p>
        </div>
        <div className="flex items-center gap-2">
          {drift.data?.states?.map((s) => (
            <DriftBadge key={`${s.loanId}-${s.conditionId}`} level={s.alertLevel} />
          ))}
          <span className={`pill ${pillForState(l.state)}`}>{prettyState(l.state)}</span>
        </div>
      </header>

      {drift.data?.states?.some((s) => s.alertLevel !== 'none') && (
        <section className="card card-padded space-y-4">
          <h2 className="text-lg font-semibold text-[var(--text)]">Drift monitor</h2>
          {drift.data.states
            .filter((s) => s.alertLevel !== 'none')
            .map((s) => (
              <DriftDetail key={s.conditionId} state={s} />
            ))}
        </section>
      )}

      <section className="grid md:grid-cols-4 gap-4">
        <Stat label="Principal" value={<Money atomic={l.principalAtomic} />} />
        <Stat label="Outstanding" value={<Money atomic={l.outstandingDebtAtomic} />} />
        <Stat label="Fee" value={<Money atomic={l.feeAtomic} />} />
        <Stat label="Health factor" value={<span className="mono">{l.healthFactor}</span>} />
      </section>

      <section className="grid md:grid-cols-2 gap-4">
        <div className="card card-padded space-y-2">
          <h2 className="text-lg font-semibold text-[var(--text)]">Repayment</h2>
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
            <div className="text-revalon-300/70">Loading preview…</div>
          )}
          <Button
            className="mt-4 w-full"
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
          <p className="text-xs text-revalon-300/70">
            In production this calls{' '}
            <span className="mono">RelayLoanManager.repayFullAndClose(loanId)</span> via wagmi and
            then registers the tx hash with the API. v1 stub: just records intent.
          </p>
        </div>

        <div className="card card-padded space-y-3">
          <h2 className="text-lg font-semibold text-[var(--text)]">Collateral</h2>
          {l.collateral?.length ? (
            l.collateral.map((c, i) => (
              <div key={i} className="border-b border-revalon-line/40 pb-3 last:border-0">
                <div className="text-[var(--text)] font-medium">
                  {c.marketTitle || c.conditionId}
                </div>
                <div className="mono text-xs text-revalon-300/60">
                  {c.conditionId.slice(0, 18)}…
                </div>
                <div className="grid grid-cols-2 gap-2 mt-2 text-sm">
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
            ))
          ) : (
            <div className="text-revalon-300/70">No collateral materialised yet.</div>
          )}
        </div>
      </section>

      <section className="card card-padded">
        <h2 className="text-lg font-semibold text-[var(--text)] mb-3">Audit & chain trail</h2>
        <div className="grid md:grid-cols-2 gap-4 text-sm">
          <Row label="Opened tx" value={<span className="mono">{l.openedTxHash || '—'}</span>} />
          <Row label="Closed tx" value={<span className="mono">{l.closedTxHash || '—'}</span>} />
          <Row label="Maturity" value={new Date(l.maturityTs * 1000).toLocaleString()} />
          <Row
            label="Closed at"
            value={l.closedAt ? new Date(l.closedAt * 1000).toLocaleString() : '—'}
          />
          <Row label="Policy version" value={<span className="mono">{l.policyVersion}</span>} />
          <Row
            label="Collateral hash"
            value={<span className="mono text-xs">{l.collateralHash}</span>}
          />
        </div>
      </section>
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-revalon-line/40 py-2 last:border-0">
      <span className="text-revalon-300/80 text-sm">{label}</span>
      <span className="text-[var(--text)]">{value}</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="card card-padded">
      <div className="text-xs text-revalon-300/70 uppercase tracking-wider">{label}</div>
      <div className="mt-2 text-2xl font-semibold text-[var(--text)]">{value}</div>
    </div>
  );
}

function pillForState(s: string) {
  if (s === 'active') return 'pill-active';
  if (s === 'closed_repaid') return 'pill-repaid';
  if (s === 'liquidation_planned') return 'pill-warn';
  if (s === 'closed_liquidated') return 'pill-danger';
  return 'pill-warn';
}
function prettyState(s: string) {
  return s.replace(/_/g, ' ');
}

function DriftBadge({ level }: { level: 'none' | 'yellow' | 'orange' | 'red' }) {
  const palette: Record<string, string> = {
    none: 'bg-emerald-500/15 text-emerald-300',
    yellow: 'bg-amber-500/20 text-amber-200',
    orange: 'bg-orange-500/25 text-orange-200',
    red: 'bg-pink-600/30 text-pink-200',
  };
  const label: Record<string, string> = {
    none: 'Stable',
    yellow: 'Drifting',
    orange: 'Alert',
    red: 'Margin call',
  };
  return (
    <span className={`pill ${palette[level] ?? 'bg-revalon-500/15 text-revalon-300'}`}>
      ● {label[level] ?? level}
    </span>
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
    <div className="rounded-lg border border-revalon-line/50 p-4 space-y-3">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="mono text-xs text-revalon-300/70 truncate" title={state.conditionId}>
          {state.conditionId.slice(0, 22)}…
        </div>
        <DriftBadge level={state.alertLevel} />
      </div>
      <div>
        <div className="flex items-center justify-between text-xs text-revalon-300/80 mb-1">
          <span>Residual value</span>
          <span className="mono">{residualPct.toFixed(1)}% of original</span>
        </div>
        <div className="h-2 w-full rounded-full bg-revalon-line/40 overflow-hidden">
          <div
            className={`h-full rounded-full ${colour}`}
            style={{ width: `${100 - residualPct}%` }}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <Metric label="Absolute drift" value={`${(state.absoluteDriftBps / 100).toFixed(2)}%`} />
        <Metric label="Velocity" value={`${Number(state.velocityBpsPerHour).toFixed(0)} bps/hr`} />
        <Metric
          label="Volume decay"
          value={`${(Number(state.volumeDecayPct) * 100).toFixed(1)}%`}
        />
        <Metric label="X-platform Δ" value={`${state.xplatformDeltaBps} bps`} />
      </div>
      <div className="text-xs text-revalon-300/60">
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
      <div className="text-revalon-300/60 uppercase tracking-wider">{label}</div>
      <div className="mono text-[var(--text)] mt-1">{value}</div>
    </div>
  );
}
