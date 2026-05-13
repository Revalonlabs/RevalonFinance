'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { CircleHelp, Landmark } from 'lucide-react';
import { useMemo, useState } from 'react';
import { parseUSDC } from '@revalon/types';
import { useApyHistory, useDepositToPool, useLenderPosition, usePoolStats } from '@/hooks/usePool';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { TxLink } from '@/components/TxLink';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export default function EarnPage() {
  const wallet = useWalletAddress();
  const stats = usePoolStats();
  const apy = useApyHistory(30);
  const position = useLenderPosition(wallet);
  const deposit = useDepositToPool(wallet);
  const [amountInput, setAmountInput] = useState('100');

  const amountAtomic = useMemo(() => {
    try {
      return parseUSDC(amountInput || '0');
    } catch {
      return '0';
    }
  }, [amountInput]);

  useEffect(() => {
    track.earnPageViewed();
  }, []);

  return (
    <div className="space-y-8">
      <header className="flex items-end justify-between flex-wrap gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
            <Landmark className="h-8 w-8 shrink-0 text-[var(--text-muted)]" aria-hidden />
            Earn yield
          </h1>
          <p className="text-revalon-300/80 mt-1 max-w-xl">
            Deposit USDC and receive <span className="mono">rlUSDC</span>. Yield comes from
            origination fees on borrower loans, with a 60/30/10 split — lenders / treasury / reserve
            fund.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" asChild>
            <Link href="/earn/positions">My position</Link>
          </Button>
          <Button asChild>
            <Link href="/faucet">Get test pUSD</Link>
          </Button>
        </div>
      </header>

      <section className="grid md:grid-cols-4 gap-4">
        <Stat label="Total deposits" value={<Money atomic={stats.data?.totalDepositsAtomic} />} />
        <Stat
          label="Deployed capital"
          value={<Money atomic={stats.data?.deployedCapitalAtomic} />}
        />
        <Stat
          label="APY (current)"
          tooltip="Current annualised yield to lenders. Floor mechanism: when utilisation < 30% the protocol guarantees a 6% floor APY by topping up from the reserve fund. Above 30%, APY tracks origination fees less treasury (30%) and reserve (10%) splits."
          value={<span className="mono">{((stats.data?.apyBps ?? 0) / 100).toFixed(2)}%</span>}
        />
        <Stat
          label="Trailing 30d APY"
          tooltip="Time-weighted average APY over the last 30 days, computed from hourly exchangeRate snapshots."
          value={
            <span className="mono">{((stats.data?.trailing30dApyBps ?? 0) / 100).toFixed(2)}%</span>
          }
        />
        <Stat
          label="Utilisation"
          tooltip="deployedCapital / totalLenderAssets. Below 30% the 6% APY floor kicks in; above 80% triggers reserve-fund top-ups."
          value={
            <span className="mono">{((stats.data?.utilisationBps ?? 0) / 100).toFixed(2)}%</span>
          }
        />
        <Stat label="Reserve fund" value={<Money atomic={stats.data?.reserveFundAtomic} />} />
        <Stat
          label="Exchange rate"
          value={<span className="mono">{stats.data?.exchangeRate ?? '1.000000'}</span>}
        />
        <Stat
          label="Zone"
          value={<span className="pill pill-active uppercase">{stats.data?.zone || 'idle'}</span>}
        />
      </section>

      <section className="card card-padded">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text)]">Lender deposit</h2>
            <p className="mt-1 text-sm text-revalon-300/80 max-w-2xl">
              Step 4b lender path: approve pUSD, deposit into RelayLendingPool, and receive rlUSDC
              lender shares. Repayments and origination fees increase the pool exchange rate over
              time.
            </p>
          </div>
          <div className="text-xs mono text-revalon-300/70">
            {wallet ? `${wallet.slice(0, 8)}…${wallet.slice(-6)}` : 'Connect wallet'}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-3">
          <div className="min-w-[220px] flex-1">
            <label htmlFor="earn-deposit" className="text-xs text-revalon-300/80 uppercase">
              Amount (pUSD)
            </label>
            <Input
              id="earn-deposit"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              inputMode="decimal"
              className="mt-1 mono"
              aria-label="Deposit amount in pUSD"
            />
          </div>
          <Button
            className="self-end"
            disabled={!wallet || BigInt(amountAtomic) <= 0n || deposit.isPending}
            onClick={() => deposit.mutate(amountAtomic)}
          >
            {deposit.isPending ? 'Depositing…' : 'Approve + deposit'}
          </Button>
          <Button variant="ghost" asChild className="self-end">
            <Link href="/borrow">Borrower path</Link>
          </Button>
        </div>
        {deposit.error ? (
          <div className="mt-3 text-sm text-rose-300/90">
            Deposit failed:{' '}
            {deposit.error instanceof Error ? deposit.error.message : 'unknown error'}
          </div>
        ) : null}
        {deposit.data ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-200">
            <span>Deposit confirmed.</span>
            <TxLink hash={deposit.data} variant="pill" label="View on Polygonscan" />
            <span className="text-revalon-300/70">
              Three transfers: pUSD in → rlUSDC minted to you → pUSD forwarded to RelayVault.
            </span>
          </div>
        ) : null}

        {position.data && BigInt(position.data.rlUsdcBalanceAtomic ?? '0') > 0n ? (
          <div className="mt-5 grid sm:grid-cols-3 gap-3 border-t border-revalon-line/40 pt-5">
            <MiniStat
              label="Total deposited"
              value={<Money atomic={position.data.usdcDepositedAtomic} />}
            />
            <MiniStat
              label="Current value"
              value={<Money atomic={position.data.currentUsdcValueAtomic} />}
              highlight
            />
            <MiniStat
              label="Yield earned"
              value={<Money atomic={position.data.yieldEarnedAtomic} />}
            />
          </div>
        ) : null}
      </section>

      <section className="card card-padded">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-[var(--text)]">APY (30 days)</h2>
          <span className="text-xs text-revalon-300/60">Hourly</span>
        </div>
        <ApyChart points={apy.data?.points || []} />
      </section>
    </div>
  );
}

function MiniStat({
  label,
  value,
  highlight,
}: {
  label: string;
  value: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border p-3 ${highlight ? 'border-revalon-500/40 bg-revalon-500/5' : 'border-revalon-line/60 bg-[color-mix(in_srgb,var(--text)_5%,transparent)]'}`}
    >
      <div className="text-[11px] text-revalon-300/70 uppercase tracking-wider">{label}</div>
      <div
        className={`mt-1 text-lg font-semibold ${highlight ? 'gradient-text' : 'text-[var(--text)]'}`}
      >
        {value}
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tooltip,
}: {
  label: string;
  value: React.ReactNode;
  tooltip?: string;
}) {
  return (
    <div className="card card-padded">
      <div className="text-xs text-revalon-300/70 uppercase tracking-wider inline-flex items-center gap-1">
        {label}
        {tooltip && (
          <span
            className="inline-flex cursor-help text-revalon-300/50"
            title={tooltip}
            aria-label={tooltip}
          >
            <CircleHelp className="h-3.5 w-3.5" aria-hidden />
          </span>
        )}
      </div>
      <div className="mt-2 text-xl font-semibold text-[var(--text)]">{value}</div>
    </div>
  );
}

function ApyChart({ points }: { points: { ts: number; apyBps: number }[] }) {
  if (!points.length) {
    return (
      <div className="h-48 flex items-center justify-center text-revalon-300/70">
        Awaiting first hourly snapshot.
      </div>
    );
  }
  const w = 720;
  const h = 180;
  const xs = points.map((p, i) => (i / Math.max(1, points.length - 1)) * (w - 24) + 12);
  const max = Math.max(...points.map((p) => p.apyBps));
  const min = Math.min(...points.map((p) => p.apyBps));
  const range = Math.max(1, max - min);
  const ys = points.map((p) => h - 16 - ((p.apyBps - min) / range) * (h - 32));
  const path =
    `M ${xs[0]} ${ys[0]} ` +
    xs
      .slice(1)
      .map((x, i) => `L ${x} ${ys[i + 1]}`)
      .join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-44">
      <defs>
        <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#d252fd" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#9021f5" stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={`${path} L ${xs[xs.length - 1]} ${h - 8} L ${xs[0]} ${h - 8} Z`} fill="url(#g)" />
      <path d={path} stroke="#dd64fc" strokeWidth="2" fill="none" />
    </svg>
  );
}
