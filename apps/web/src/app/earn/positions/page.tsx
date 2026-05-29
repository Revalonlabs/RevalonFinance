'use client';

import type { ReactNode } from 'react';
import { AlertTriangle, Wallet } from 'lucide-react';
import { useLenderPositionModel, usePoolModel } from '@/hooks/useLoanModel';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { Card, CardContent } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';
import { configuredChainLabel } from '@/lib/network';
import { toUserMessage } from '@/lib/api-errors';
import { DepositWithdrawCard } from '../DepositWithdrawCard';

export default function EarnPositionsPage() {
  const wallet = useWalletAddress();
  const pos = useLenderPositionModel(wallet);
  const stats = usePoolModel();

  return (
    <div className="space-y-10 pb-20">
      <section className="reveal-section reveal-d-1 space-y-3">
        <p className="eyebrow">{configuredChainLabel()}</p>
        <h1 className="flex flex-wrap items-center gap-3 text-4xl font-semibold tracking-tight text-[var(--text)] md:text-5xl">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            <Wallet className="h-6 w-6" strokeWidth={1.75} aria-hidden />
          </span>
          My pool position
        </h1>
        <p className="font-mono text-[13px] text-[var(--text-muted)]">
          {wallet || '— connect wallet —'}
        </p>
      </section>

      {pos.isLoading ? <p className="text-sm text-[var(--text-muted)]">Loading position…</p> : null}
      {pos.error ? <p className="text-sm text-rose-300">{toUserMessage(pos.error)}</p> : null}

      {pos.data && !pos.data.indexerSynced ? (
        <section
          className="reveal-section reveal-d-2 rounded-2xl border border-amber-300/40 bg-amber-50/40 px-5 py-4 text-amber-900 ring-1 ring-amber-200/40 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-100"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
            <div className="space-y-1 text-sm leading-relaxed">
              <p className="font-medium">Position history is being rebuilt</p>
              <p className="text-amber-900/80 dark:text-amber-100/80">
                Your on-chain rlUSDC balance does not match the indexed deposit ledger — likely one
                or more Deposited events were missed. Your
                <span className="font-mono"> rlUSDC balance</span> and{' '}
                <span className="font-mono">current value</span> below are accurate (read from
                chain), but cost basis and yield are shown as &ldquo;—&rdquo; until the indexer
                catches up.
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {pos.data ? (
        <section className="reveal-section reveal-d-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Stat
            label="rlUSDC balance"
            value={
              <Money variant="stat" atomic={pos.data.rlUsdcBalance.toAtomic()} symbol="rlUSDC" />
            }
          />
          <Stat
            label="Cost basis"
            value={
              !pos.data.indexerSynced ? (
                <UnknownStat hint="indexer rebuilding" />
              ) : (
                <Money variant="stat" atomic={pos.data.costBasis.toAtomic()} />
              )
            }
          />
          <Stat
            label="Current value"
            value={<Money variant="stat" accent atomic={pos.data.currentValue.toAtomic()} />}
          />
          <Stat
            label="Yield earned"
            value={
              !pos.data.indexerSynced ? (
                <UnknownStat hint="indexer rebuilding" />
              ) : (
                <Money variant="stat" atomic={pos.data.yieldEarned.toAtomic()} />
              )
            }
          />
          <Stat
            label="Exchange rate"
            value={<span className="font-mono">{pos.data.dto.exchangeRate}</span>}
          />
          <Stat
            label="Last updated"
            value={
              <span className="font-mono text-sm">
                {new Date(pos.data.dto.lastUpdatedAt * 1000).toLocaleString()}
              </span>
            }
          />
        </section>
      ) : null}

      {/*
        Manage section — Deposit / Withdraw tabs. We render the same tabbed
        card that lives on /earn so users have one canonical action surface,
        but default to the Withdraw tab here since users arriving on
        /earn/positions almost always intend to redeem.
      */}
      <section className="reveal-section reveal-d-3">
        <DepositWithdrawCard
          wallet={wallet}
          position={pos.data?.dto}
          stats={stats.data?.dto}
          initialTab="withdraw"
        />
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-6">
        <p className="eyebrow">{label}</p>
        <div className="mt-3 tabular-nums">{value}</div>
      </CardContent>
    </Card>
  );
}

function UnknownStat({ hint }: { hint: string }) {
  return (
    <span className="inline-flex items-baseline gap-2">
      <span className="font-mono text-[var(--text-muted)]">—</span>
      <span className="text-xs font-normal text-[var(--text-muted)]">({hint})</span>
    </span>
  );
}
