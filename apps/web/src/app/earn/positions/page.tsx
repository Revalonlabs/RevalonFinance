'use client';

import type { ReactNode } from 'react';
import { Wallet } from 'lucide-react';
import { useLenderPosition } from '@/hooks/usePool';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { Card, CardContent } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';
import { configuredChainLabel } from '@/lib/network';

export default function EarnPositionsPage() {
  const wallet = useWalletAddress();
  const pos = useLenderPosition(wallet);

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
      {pos.error ? (
        <p className="text-sm text-rose-300">Failed: {(pos.error as Error).message}</p>
      ) : null}

      {pos.data ? (
        <section className="reveal-section reveal-d-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Stat
            label="rlUSDC balance"
            value={<Money atomic={pos.data.rlUsdcBalanceAtomic} symbol="rlUSDC" />}
          />
          <Stat
            label="Cost basis"
            value={<Money atomic={pos.data.costBasisAtomic ?? pos.data.usdcDepositedAtomic} />}
          />
          <Stat
            label="Current value"
            value={<Money accent atomic={pos.data.currentUsdcValueAtomic} />}
          />
          <Stat label="Yield earned" value={<Money atomic={pos.data.yieldEarnedAtomic} />} />
          <Stat
            label="Exchange rate"
            value={<span className="font-mono">{pos.data.exchangeRate}</span>}
          />
          <Stat
            label="Last updated"
            value={
              <span className="font-mono text-sm">
                {new Date(pos.data.lastUpdatedAt * 1000).toLocaleString()}
              </span>
            }
          />
        </section>
      ) : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-6">
        <p className="eyebrow">{label}</p>
        <div className="mt-3 text-2xl font-semibold tracking-tight text-[var(--text)]">{value}</div>
      </CardContent>
    </Card>
  );
}
