'use client';

import { useEffect, useState } from 'react';
import { useKalshiPositions, useStoreKalshiKey, useKalshiSnapshot } from '@/hooks/useKalshi';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BarChart3, KeyRound } from 'lucide-react';

export default function KalshiPage() {
  const wallet = useWalletAddress();
  const positions = useKalshiPositions(wallet);
  const storeKey = useStoreKalshiKey();
  const snapshot = useKalshiSnapshot();

  const [apiKey, setApiKey] = useState('');
  const [subAccount, setSubAccount] = useState('');

  useEffect(() => {
    track.kalshiPageViewed();
  }, []);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
          <BarChart3 className="h-8 w-8 shrink-0 text-[var(--text-muted)]" aria-hidden />
          Kalshi integration
        </h1>
        <p className="text-revalon-300/80 mt-1 max-w-2xl">
          Kalshi is a CFTC-regulated exchange — positions are off-chain. Revalon supports it via API
          attestation + a 20% on-chain USDC security deposit. Submit a read-only API key below; we
          envelope-encrypt it at rest.
        </p>
      </header>

      <section className="card card-padded space-y-4">
        <h2 className="text-lg font-semibold text-[var(--text)]">Before you start — three steps</h2>
        <ol className="space-y-3 text-sm text-revalon-300/90 list-decimal list-inside">
          <li>
            Create a Kalshi <strong>demo</strong> account at{' '}
            <a
              href="https://demo.kalshi.co"
              target="_blank"
              rel="noreferrer"
              className="underline text-revalon-200 hover:text-[var(--text)]"
            >
              demo.kalshi.co
            </a>
            . Demo runs against the same API as production but with paper money.
          </li>
          <li>
            In your Kalshi profile, generate a <strong>read-only</strong> API key. Revalon never
            needs trade permissions.
          </li>
          <li>
            Get test USDC from the{' '}
            <a href="/faucet" className="underline text-revalon-200 hover:text-[var(--text)]">
              Revalon faucet
            </a>{' '}
            (you&apos;ll need 20% of your Kalshi position size as on-chain security deposit).
          </li>
        </ol>
      </section>

      <section className="card card-padded space-y-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-[var(--text)]">
          <KeyRound className="h-5 w-5 shrink-0 text-revalon-300/80" aria-hidden />
          API key
        </h2>
        <p className="text-xs text-revalon-300/70">
          Keys are envelope-encrypted with AES-256 + AWS KMS. We only ever read positions, never
          trade.
        </p>
        <div className="grid md:grid-cols-2 gap-3">
          <Input
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="kalshi_••••"
            className="mono"
          />
          <Input
            value={subAccount}
            onChange={(e) => setSubAccount(e.target.value)}
            placeholder="Sub-account (optional)"
            className="mono"
          />
        </div>
        <div className="flex gap-2">
          <Button
            disabled={!wallet || !apiKey || storeKey.isPending}
            onClick={() => {
              if (!wallet) return;
              storeKey.mutate({ address: wallet, apiKey, subAccountId: subAccount || undefined });
              track.kalshiApiKeySubmitted();
            }}
          >
            {storeKey.isPending ? 'Storing…' : 'Save & verify'}
          </Button>
          <Button
            variant="ghost"
            disabled={!wallet || snapshot.isPending}
            onClick={() => wallet && snapshot.mutate(wallet)}
          >
            {snapshot.isPending ? 'Snapshotting…' : 'Build snapshot'}
          </Button>
        </div>
        {storeKey.isError && (
          <div className="text-pink-400 text-sm">{(storeKey.error as Error).message}</div>
        )}
        {storeKey.data && (
          <div className="text-revalon-400 text-sm">
            Stored! apiKeyId: <span className="mono">{storeKey.data.apiKeyId}</span>
          </div>
        )}
      </section>

      <section className="card card-padded space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text)]">Health</h2>
          <span className={`pill ${positions.data?.apiKeyOk ? 'pill-active' : 'pill-warn'}`}>
            {positions.data?.apiKeyOk ? 'Linked' : 'Not linked'}
          </span>
        </div>
        <div className="grid md:grid-cols-3 gap-4 text-sm">
          <Stat
            label="Last polled"
            value={
              positions.data?.lastPolledAt
                ? new Date(positions.data.lastPolledAt * 1000).toLocaleString()
                : '—'
            }
          />
          <Stat
            label="Positions value"
            value={<Money atomic={positions.data?.positionsValueAtomic} />}
          />
          <Stat
            label="Drawdown"
            value={
              <span className={`mono ${positions.data?.marginCallActive ? 'text-pink-400' : ''}`}>
                {((positions.data?.drawdownBps ?? 0) / 100).toFixed(2)}%
              </span>
            }
          />
        </div>
      </section>

      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-revalon-300/70 text-xs uppercase tracking-wider">
            <tr>
              <th className="text-left p-4">Ticker</th>
              <th className="text-left p-4">Market</th>
              <th className="text-right p-4">YES</th>
              <th className="text-right p-4">NO</th>
              <th className="text-right p-4">Floor</th>
              <th className="text-right p-4">Residual</th>
              <th className="text-right p-4">Last px</th>
            </tr>
          </thead>
          <tbody>
            {positions.data?.positions?.map((p) => (
              <tr key={p.ticker} className="border-t border-revalon-line/40">
                <td className="p-4 mono">{p.ticker}</td>
                <td className="p-4 text-[var(--text)]">{p.marketTitle}</td>
                <td className="p-4 text-right mono">{p.yesContracts}</td>
                <td className="p-4 text-right mono">{p.noContracts}</td>
                <td className="p-4 text-right">
                  <Money atomic={p.floorPairsAtomic} symbol="" decimals={2} />
                </td>
                <td className="p-4 text-right">
                  <Money atomic={p.residualAtomic} symbol="" decimals={2} />{' '}
                  <span className="text-xs text-revalon-300/60">{p.residualSide}</span>
                </td>
                <td className="p-4 text-right mono">{(p.lastPriceBps / 100).toFixed(2)}%</td>
              </tr>
            ))}
            {positions.data && (positions.data.positions?.length ?? 0) === 0 && (
              <tr>
                <td colSpan={7} className="p-10 text-center text-revalon-300/70">
                  No Kalshi positions found yet. Link an API key above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="card card-padded">
      <div className="text-xs text-revalon-300/70 uppercase tracking-wider">{label}</div>
      <div className="mt-1 text-base text-[var(--text)]">{value}</div>
    </div>
  );
}
