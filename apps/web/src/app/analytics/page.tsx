'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { formatUSDC } from '@revalon/types';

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
  marketsSupported: number;
  updatedAtUnix: number;
  polygonscanBaseUrl: string;
  loanManagerAddress: string;
  chain: string;
};

const REFRESH_MS = 30_000;

function pctFromBps(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

function usdcFromAtomic(atomic: string, decimals = 2): string {
  return formatUSDC(atomic, { decimals });
}

function isHexAddress(value: string | undefined): value is string {
  return !!value && /^0x[a-fA-F0-9]{40}$/.test(value);
}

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
        const res = await fetch('/api/v1/public/stats', { cache: 'no-store' });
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
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-10">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight text-[var(--text)]">
          Revalon Live Analytics
        </h1>
        <p className="text-sm text-[var(--text-muted)]">
          {stats
            ? `${stats.betaUsers} wallets in private beta · ${stats.waitlistSize} on waitlist`
            : 'Loading live protocol metrics...'}
        </p>
        {updatedAgo !== null ? (
          <p className="text-xs text-[var(--text-faint)]">Last updated {updatedAgo}s ago</p>
        ) : null}
      </header>

      {loading ? <p className="text-sm text-[var(--text-muted)]">Fetching live data...</p> : null}
      {error ? <p className="text-sm text-rose-300">{error}</p> : null}

      {stats ? (
        <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <Metric title="Total Loans Opened" value={`${stats.totalLoansOpened}`} />
          <Metric
            title="Total Value Borrowed"
            value={`${usdcFromAtomic(stats.totalValueBorrowed)} USDC`}
          />
          <Metric title="Active Loans" value={`${stats.activeLoans}`} />
          <Metric title="Repayment Rate" value={pctFromBps(stats.repaymentRateBps)} />
          <Metric title="Total Deposits" value={`${usdcFromAtomic(stats.totalDeposits)} USDC`} />
          <Metric title="Current APY" value={pctFromBps(stats.currentApyBps)} />
          <Metric title="Utilisation" value={pctFromBps(stats.utilisationBps)} />
          <Metric title="Beta Users" value={`${stats.betaUsers}`} />
          <Metric title="Markets Supported" value={`${stats.marketsSupported}`} />
        </section>
      ) : null}

      {stats ? (
        <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 text-sm text-[var(--text-muted)]">
          {isHexAddress(stats.loanManagerAddress) ? (
            <p>
              On-chain verification:{' '}
              <Link
                href={`${stats.polygonscanBaseUrl}/address/${stats.loanManagerAddress}`}
                target="_blank"
                className="underline underline-offset-4"
              >
                Loan manager on Polygonscan
              </Link>
            </p>
          ) : (
            <p>
              On-chain verification link will appear once the loan manager address is configured.
            </p>
          )}
        </section>
      ) : null}
    </main>
  );
}

function Metric({ title, value }: { title: string; value: string }) {
  return (
    <article className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
      <p className="text-xs uppercase tracking-wide text-[var(--text-faint)]">{title}</p>
      <p className="mt-2 font-mono text-2xl text-[var(--text)]">{value}</p>
    </article>
  );
}
