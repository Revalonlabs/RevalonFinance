'use client';

import { useLenderPosition } from '@/hooks/usePool';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { Wallet } from 'lucide-react';

export default function EarnPositionsPage() {
  const wallet = useWalletAddress();
  const pos = useLenderPosition(wallet);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
          <Wallet className="h-8 w-8 shrink-0 text-[var(--text-muted)]" aria-hidden />
          My pool position
        </h1>
        <p className="text-revalon-300/80 mt-1 mono">{wallet || '— sign in —'}</p>
      </header>

      {pos.isLoading && <div className="text-revalon-300/70">Loading…</div>}
      {pos.error && <div className="text-pink-400">Failed: {(pos.error as Error).message}</div>}

      {pos.data && (
        <section className="grid md:grid-cols-3 gap-4">
          <Stat
            label="rlUSDC balance"
            value={<Money atomic={pos.data.rlUsdcBalanceAtomic} symbol="rlUSDC" />}
          />
          <Stat label="USDC deposited" value={<Money atomic={pos.data.usdcDepositedAtomic} />} />
          <Stat label="Current value" value={<Money atomic={pos.data.currentUsdcValueAtomic} />} />
          <Stat label="Yield earned" value={<Money atomic={pos.data.yieldEarnedAtomic} />} />
          <Stat
            label="Exchange rate"
            value={<span className="mono">{pos.data.exchangeRate}</span>}
          />
          <Stat
            label="Last updated"
            value={
              <span className="mono text-sm">
                {new Date(pos.data.lastUpdatedAt * 1000).toLocaleString()}
              </span>
            }
          />
        </section>
      )}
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
