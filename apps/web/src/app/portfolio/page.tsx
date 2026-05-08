'use client';

import { useState } from 'react';
import { usePortfolio, useRefreshPortfolio } from '@/hooks/usePortfolio';
import { useLenderPosition } from '@/hooks/usePool';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import Link from 'next/link';

export default function PortfolioPage() {
  const wallet = useWalletAddress();
  const [override, setOverride] = useState('');
  const address = override || wallet;
  const portfolio = usePortfolio(address);
  const refresh = useRefreshPortfolio();
  const lender = useLenderPosition(address);
  const hasLenderPosition =
    !!lender.data && BigInt(lender.data.rlUsdcBalanceAtomic ?? '0') > 0n;

  return (
    <div className="space-y-8">
      <header className="flex items-end justify-between gap-6 flex-wrap">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-white">Portfolio</h1>
          <p className="text-revalon-300/80 mt-1">
            Floor, risk, and unsupported decomposition for{' '}
            <span className="mono">{address || '— sign in or paste address —'}</span>
          </p>
        </div>
        <div className="flex gap-2 items-center">
          <input
            value={override}
            onChange={(e) => setOverride(e.target.value)}
            placeholder="0x… (optional override)"
            className="w-[420px] mono"
          />
          <button
            className="btn-primary"
            disabled={!address || refresh.isPending}
            onClick={() => address && refresh.mutate(address)}
          >
            {refresh.isPending ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </header>

      <section className="grid md:grid-cols-4 gap-4">
        <Stat label="Floor (mergeable pairs)" value={portfolio.data?.breakdown.floorAtomic} />
        <Stat label="Risk (residual at mark)" value={portfolio.data?.breakdown.riskAtomic} />
        <Stat label="Unsupported" value={portfolio.data?.breakdown.unsupportedAtomic} />
        <Stat label="Borrowable now" value={portfolio.data?.breakdown.borrowableNowAtomic} highlight />
      </section>

      <section className="card">
        <div className="px-5 py-4 border-b border-revalon-line/70 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-white">Lending position</h2>
            <p className="text-xs text-revalon-300/70 mt-1">
              Your share of <span className="mono">RelayLendingPool</span> — deposits earn yield from
              borrower origination fees (60% lender / 30% treasury / 10% reserve).
            </p>
          </div>
          <Link href="/earn" className="btn-ghost text-sm">
            {hasLenderPosition ? 'Manage' : 'Deposit'}
          </Link>
        </div>
        {hasLenderPosition ? (
          <div className="grid md:grid-cols-4 gap-4 p-5">
            <Stat
              label="Total deposited"
              value={lender.data!.usdcDepositedAtomic}
            />
            <Stat
              label="Current value"
              value={lender.data!.currentUsdcValueAtomic}
              highlight
            />
            <Stat label="Yield earned" value={lender.data!.yieldEarnedAtomic} />
            <div className="card card-padded">
              <div className="text-xs text-revalon-300/70 uppercase tracking-wider">rlUSDC balance</div>
              <div className="mt-2 text-2xl font-semibold text-white">
                <Money atomic={lender.data!.rlUsdcBalanceAtomic} symbol="rlUSDC" />
              </div>
              <div className="mt-1 text-[11px] text-revalon-300/60">
                Exchange rate: <span className="mono">{lender.data!.exchangeRate}</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="px-5 py-8 text-center text-sm text-revalon-300/70">
            No lender deposits yet.{' '}
            <Link href="/earn" className="underline hover:text-revalon-200">
              Open a lending position →
            </Link>
          </div>
        )}
      </section>

      <section className="card">
        <div className="px-5 py-4 border-b border-revalon-line/70 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Position legs</h2>
          <span className="text-xs text-revalon-300/70">
            {portfolio.data?.legs.length ?? 0} legs · policy v{portfolio.data?.policyVersion}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-revalon-300/70 text-xs uppercase tracking-wider">
              <tr>
                <th className="text-left p-4">Market</th>
                <th className="text-right p-4">YES</th>
                <th className="text-right p-4">NO</th>
                <th className="text-right p-4">Floor</th>
                <th className="text-right p-4">Residual</th>
                <th className="text-right p-4">Status</th>
              </tr>
            </thead>
            <tbody>
              {portfolio.data?.legs.map((leg, i) => (
                <tr key={leg.conditionId + i} className="border-t border-revalon-line/40">
                  <td className="p-4">
                    <div className="text-white font-medium">
                      {leg.marketTitle || 'Untitled market'}
                    </div>
                    <div className="mono text-xs text-revalon-300/60">
                      {leg.conditionId.slice(0, 18)}…
                    </div>
                  </td>
                  <td className="p-4 text-right"><Money atomic={leg.yesBalanceAtomic} symbol="" decimals={2} /></td>
                  <td className="p-4 text-right"><Money atomic={leg.noBalanceAtomic} symbol="" decimals={2} /></td>
                  <td className="p-4 text-right"><Money atomic={leg.floorPairsAtomic} symbol="" decimals={2} /></td>
                  <td className="p-4 text-right">
                    <Money atomic={leg.residualAtomic} symbol="" decimals={2} />
                    {leg.residualSide !== 'NONE' && (
                      <span className="ml-1 text-xs text-revalon-300/60">{leg.residualSide}</span>
                    )}
                  </td>
                  <td className="p-4 text-right">
                    {leg.isAllowlisted ? (
                      <span className="pill pill-active">Allowlisted</span>
                    ) : (
                      <span className="pill pill-warn">{leg.unsupportedReason || 'Unsupported'}</span>
                    )}
                  </td>
                </tr>
              ))}
              {portfolio.data && portfolio.data.legs.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-10 text-center">
                    <div className="text-revalon-300/80">
                      No Polymarket positions found in this wallet yet.
                    </div>
                    <div className="mt-3 inline-flex items-center gap-3">
                      <Link href="/faucet" className="btn-primary">
                        Get test positions →
                      </Link>
                      <button
                        className="btn-ghost text-sm"
                        onClick={() => address && refresh.mutate(address)}
                      >
                        Refresh
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="flex justify-end">
        <Link
          href="/borrow"
          className="btn-primary"
        >
          Continue to borrow →
        </Link>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string | undefined;
  highlight?: boolean;
}) {
  return (
    <div className={`card card-padded ${highlight ? 'shadow-glow border-revalon-500/40' : ''}`}>
      <div className="text-xs text-revalon-300/70 uppercase tracking-wider">{label}</div>
      <div className={`mt-2 text-2xl font-semibold ${highlight ? 'gradient-text' : 'text-white'}`}>
        <Money atomic={value} symbol="USDC" />
      </div>
    </div>
  );
}
