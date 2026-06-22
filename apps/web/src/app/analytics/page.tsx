'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  BarChart3,
  Banknote,
  ExternalLink,
  Gauge,
  Percent,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { PageChrome } from '@/components/layout/PageChrome';
import { SnapshotMetric } from '@/components/layout/SnapshotMetric';
import { Money } from '@/components/Money';
import { surfacePremium } from '@/lib/chrome';

type PublicStats = {
  totalLoansOpened: number;
  totalValueBorrowed: string;
  activeLoans: number;
  repaymentRateBps: number;
  totalDeposits: string;
  currentApyBps: number;
  utilisationBps: number;
  betaUsers: number;
  waitlistSize: number;
  updatedAtUnix: number;
  polygonscanBaseUrl: string;
  loanManagerAddress: string;
  chain: string;
};

// Traction metrics change on reconciler ticks (60s+), not sub-minute. Align poll
// with API Cache-Control (max-age=60) so the browser can serve stale-while-revalidate.
const REFRESH_MS = 60_000;

function pctFromBps(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

function isHexAddress(value: string | undefined): value is string {
  return !!value && /^0x[a-fA-F0-9]{40}$/.test(value);
}

const statValue = 'font-mono text-xl font-medium tracking-normal text-[var(--text)]';

export default function AnalyticsPage() {
  const [stats, setStats] = useState<PublicStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowUnix, setNowUnix] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const tick = setInterval(() => setNowUnix(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      try {
        const res = await fetch('/api/v1/public/stats');
        if (!res.ok) throw new Error(`request_failed_${res.status}`);
        const json = (await res.json()) as PublicStats;
        if (cancelled) return;
        setStats(json);
        setError(null);
      } catch {
        if (!cancelled) setError('Could not load live protocol stats.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void pull();
    const id = setInterval(pull, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const updatedAgo = useMemo(() => {
    if (!stats?.updatedAtUnix) return null;
    return Math.max(0, nowUnix - stats.updatedAtUnix);
  }, [nowUnix, stats?.updatedAtUnix]);

  return (
    <div className="space-y-8">
      <PageChrome
        className="reveal-section reveal-d-1 space-y-3"
        eyebrow="Live protocol metrics"
        icon={
          <BarChart3 className="h-7 w-7 text-[var(--text-muted)]" strokeWidth={1.75} aria-hidden />
        }
        title="Traction"
        description="Real on-chain activity across the Revalon lending protocol — refreshed every minute and verifiable on-chain."
        actions={
          stats ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[12px] text-[var(--text-muted)]">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--green)] opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--green)]" />
              </span>
              Live{updatedAgo !== null ? ` · ${updatedAgo}s ago` : ''}
            </span>
          ) : null
        }
      />

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={`${surfacePremium} h-24 animate-pulse`} aria-hidden />
          ))}
        </div>
      ) : null}
      {error ? (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      ) : null}

      {stats ? (
        <>
          {/* Headline band — the numbers investors scan first */}
          <section className={`reveal-section reveal-d-2 ${surfacePremium} p-6 sm:p-8`}>
            <div className="grid gap-6 sm:grid-cols-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                  Total value borrowed
                </p>
                <div className="mt-1.5">
                  <Money variant="display" atomic={stats.totalValueBorrowed} />
                </div>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                  Loans opened
                </p>
                <p className="mt-1.5 font-mono text-3xl font-medium text-[var(--text)]">
                  {stats.totalLoansOpened}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                  Repayment rate
                </p>
                <p className="mt-1.5 font-mono text-3xl font-medium text-[var(--green)]">
                  {pctFromBps(stats.repaymentRateBps)}
                </p>
              </div>
            </div>
            <p className="mt-6 border-t border-[var(--line)] pt-4 text-[13px] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text)]">{stats.betaUsers}</span> wallets in
              private beta ·{' '}
              <span className="font-medium text-[var(--text)]">{stats.waitlistSize}</span> on the
              waitlist
            </p>
          </section>

          {/* Detail grid */}
          <section className="reveal-section reveal-d-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <SnapshotMetric
              icon={<Banknote className="h-4 w-4" aria-hidden />}
              label="Total deposits"
              tip="USDC supplied to the lending pool by lenders."
              value={<Money variant="stat" atomic={stats.totalDeposits} />}
            />
            <SnapshotMetric
              icon={<Activity className="h-4 w-4" aria-hidden />}
              label="Active loans"
              tip="Loans currently open and accruing interest."
              value={<span className={statValue}>{stats.activeLoans}</span>}
            />
            <SnapshotMetric
              icon={<Percent className="h-4 w-4" aria-hidden />}
              label="Current APY"
              tip="Annualised yield paid to lenders right now."
              value={<span className={statValue}>{pctFromBps(stats.currentApyBps)}</span>}
            />
            <SnapshotMetric
              icon={<Gauge className="h-4 w-4" aria-hidden />}
              label="Utilisation"
              tip="Share of pooled USDC currently lent out."
              value={<span className={statValue}>{pctFromBps(stats.utilisationBps)}</span>}
            />
            <SnapshotMetric
              icon={<Users className="h-4 w-4" aria-hidden />}
              label="Beta users"
              tip="Allowlisted wallets with redeemed invites."
              value={<span className={statValue}>{stats.betaUsers}</span>}
            />
            <SnapshotMetric
              icon={<TrendingUp className="h-4 w-4" aria-hidden />}
              label="Waitlist"
              tip="People who requested access and are awaiting onboarding."
              value={<span className={statValue}>{stats.waitlistSize}</span>}
            />
          </section>

          {/* On-chain verification */}
          <section
            className={`reveal-section reveal-d-4 ${surfacePremium} flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between`}
          >
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--green)]" aria-hidden />
              <div>
                <p className="text-sm font-medium text-[var(--text)]">Verifiable on-chain</p>
                <p className="text-[13px] text-[var(--text-muted)]">
                  Every metric is derived from public contract events on {stats.chain}.
                </p>
              </div>
            </div>
            {isHexAddress(stats.loanManagerAddress) ? (
              <Link
                href={`${stats.polygonscanBaseUrl}/address/${stats.loanManagerAddress}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-[13px] font-medium text-[var(--text)] transition-colors hover:text-[var(--brand)]"
              >
                Loan manager contract
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </Link>
            ) : (
              <span className="text-xs text-[var(--text-faint)]">
                Contract link appears once configured.
              </span>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
