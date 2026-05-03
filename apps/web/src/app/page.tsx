'use client';

import Link from 'next/link';
import { usePoolStats } from '@/hooks/usePool';
import { useSystemStatus } from '@/hooks/useAdmin';
import { Money } from '@/components/Money';
import { usePrivy } from '@privy-io/react-auth';

const HIGHLIGHTS = [
  {
    title: 'Borrow without selling',
    body: 'Lock your YES + NO pairs as collateral. Keep the upside, unlock USDC liquidity today.',
  },
  {
    title: 'Floor-aware risk pricing',
    body: 'Your principal floor is the merge value: 1 YES + 1 NO = 1 USDC, guaranteed by the protocol.',
  },
  {
    title: 'Polymarket and Kalshi',
    body: 'Polymarket via on-chain CTF custody. Kalshi via API attestation + 20% on-chain security deposit.',
  },
];

export default function HomePage() {
  const { ready, authenticated, login } = usePrivy();
  const stats = usePoolStats();
  const status = useSystemStatus();

  return (
    <div className="space-y-12">
      <section className="grid lg:grid-cols-[1.4fr_1fr] gap-10 items-center">
        <div>
          <span className="inline-flex items-center gap-2 rounded-full border border-revalon-500/30 bg-revalon-700/15 px-3 py-1 text-xs text-revalon-300">
            <span className="h-1.5 w-1.5 rounded-full bg-revalon-400 animate-pulse" />
            Polygon Amoy testnet · Live
          </span>
          <h1 className="mt-5 text-5xl md:text-6xl font-semibold leading-tight tracking-tight">
            <span className="gradient-text">Floor-aware</span> lending for{' '}
            <span className="gradient-text">prediction market</span> traders.
          </h1>
          <p className="mt-6 text-lg text-revalon-100/80 max-w-2xl">
            Revalon lends USDC against your Polymarket and Kalshi positions. We never sell
            your conviction — we lend against the merge floor and price the residual at
            mark. Repay any time before maturity to release your full collateral.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {ready && !authenticated ? (
              <button onClick={() => login()} className="btn-primary">
                Sign in to start
              </button>
            ) : (
              <Link href="/portfolio" className="btn-primary">
                See your borrow base
              </Link>
            )}
            <Link href="/earn" className="btn-ghost">
              Earn yield as a lender
            </Link>
          </div>
        </div>
        <div className="card card-padded space-y-4">
          <div className="text-revalon-300/70 text-xs uppercase tracking-wider">
            Protocol pulse
          </div>
          <Stat
            label="Total deposits"
            value={<Money atomic={stats.data?.totalDepositsAtomic} symbol="USDC" />}
          />
          <Stat
            label="Deployed capital"
            value={<Money atomic={stats.data?.deployedCapitalAtomic} symbol="USDC" />}
          />
          <Stat
            label="Reserve fund"
            value={<Money atomic={stats.data?.reserveFundAtomic} symbol="USDC" />}
          />
          <Stat
            label="APY (current)"
            value={
              <span className="mono">
                {((stats.data?.apyBps ?? 0) / 100).toFixed(2)}%
              </span>
            }
          />
          <Stat
            label="Utilisation"
            value={
              <span className="mono">
                {((stats.data?.utilisationBps ?? 0) / 100).toFixed(2)}%
              </span>
            }
          />
          <Stat
            label="Zone"
            value={
              <span className="pill pill-active uppercase">
                {stats.data?.zone || 'idle'}
              </span>
            }
          />
          <Stat
            label="System mode"
            value={
              <span className="pill pill-active">
                {status.data?.mode || 'NORMAL'}
              </span>
            }
          />
        </div>
      </section>

      <section className="grid md:grid-cols-3 gap-5">
        {HIGHLIGHTS.map((h) => (
          <div key={h.title} className="card card-padded">
            <h3 className="text-lg font-semibold text-white tracking-tight">{h.title}</h3>
            <p className="mt-2 text-sm text-revalon-100/70">{h.body}</p>
          </div>
        ))}
      </section>

      <section className="card card-padded">
        <h2 className="text-xl font-semibold text-white tracking-tight">How it works</h2>
        <ol className="mt-4 grid md:grid-cols-4 gap-4 text-sm">
          {[
            ['Connect', 'Connect your wallet via Privy. Embedded wallets available.'],
            ['Snapshot', 'We read your CTF balances and decompose floor + risk + unsupported.'],
            ['Quote', 'Get a signed off-chain quote. Pick your principal and maturity.'],
            ['Borrow', 'Submit on-chain. USDC streams to your wallet; collateral locks.'],
          ].map(([t, b], i) => (
            <li key={t} className="rounded-xl border border-revalon-line/70 p-4 bg-revalon-card/50">
              <div className="text-xs text-revalon-300/70">Step {i + 1}</div>
              <div className="mt-1 font-medium text-white">{t}</div>
              <div className="mt-1 text-revalon-100/75 text-[13px] leading-relaxed">{b}</div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-revalon-line/60 pb-3 last:border-0 last:pb-0">
      <div className="text-revalon-300/80 text-sm">{label}</div>
      <div className="text-white text-base">{value}</div>
    </div>
  );
}
