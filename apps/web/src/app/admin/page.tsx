'use client';

import { useState } from 'react';
import {
  useActiveDriftAlerts,
  useAllowlistConditions,
  useAuditEvents,
  useCategoryUtilisation,
  useShadowAnalyse,
  useSystemStatus,
  useUpsertMarket,
} from '@/hooks/useAdmin';
import { useLoansModel } from '@/hooks/useLoanModel';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Shield } from 'lucide-react';
import { TestnetTools } from '@/components/admin/TestnetTools';
import { isTestnet } from '@/lib/network';
import { toUserMessage } from '@/lib/api-errors';

export default function AdminPage() {
  const status = useSystemStatus();
  const conditions = useAllowlistConditions();
  const audit = useAuditEvents();
  const upsert = useUpsertMarket();
  const shadow = useShadowAnalyse();
  const driftAlerts = useActiveDriftAlerts();
  const categories = useCategoryUtilisation();

  // Testnet liquidation harness — only rendered on non-mainnet chains.
  // Loans are listed for the currently connected admin wallet; that's
  // sufficient for the bad-debt test flow where the same wallet creates the
  // YES-only loan and runs the harness. If we ever need cross-wallet loans
  // here, swap in an admin-scoped listAllLoans endpoint.
  const adminWallet = useWalletAddress();
  const loansQuery = useLoansModel(adminWallet);
  const adminLoans = loansQuery.data ?? [];

  const [conditionId, setConditionId] = useState('');
  const [title, setTitle] = useState('');
  const [yesId, setYesId] = useState('');
  const [noId, setNoId] = useState('');
  const [maturity, setMaturity] = useState('');

  const [analysisAddr, setAnalysisAddr] = useState('');

  return (
    <div className="space-y-8">
      <header>
        <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
          <Shield className="h-8 w-8 shrink-0 text-emerald-300/80" aria-hidden />
          Admin
        </h1>
        <p className="mt-1 text-[var(--text-muted)]">
          Operational console — system status, allowlist, audit, shadow analyses.
        </p>
      </header>

      {isTestnet() ? <TestnetTools loans={adminLoans} /> : null}

      {status.error ? <AdminError text={`System status: ${toUserMessage(status.error)}`} /> : null}
      {conditions.error ? (
        <AdminError text={`Allowlist: ${toUserMessage(conditions.error)}`} />
      ) : null}
      {audit.error ? <AdminError text={`Audit events: ${toUserMessage(audit.error)}`} /> : null}

      <section className="grid md:grid-cols-4 gap-4">
        <Stat
          label="Mode"
          value={<span className="pill pill-active">{status.data?.mode || '—'}</span>}
        />
        <Stat
          label="Policy version"
          value={<span className="mono">{status.data?.policyVersion}</span>}
        />
        <Stat
          label="LTV floor (Polymarket)"
          value={
            <span className="mono">{((status.data?.ltvFloorBps ?? 0) / 100).toFixed(2)}%</span>
          }
        />
        <Stat
          label="LTV risk (Polymarket)"
          value={<span className="mono">{((status.data?.ltvRiskBps ?? 0) / 100).toFixed(2)}%</span>}
        />
        <Stat
          label="LTV floor (Kalshi)"
          value={
            <span className="mono">
              {((status.data?.ltvKalshiFloorBps ?? 0) / 100).toFixed(2)}%
            </span>
          }
        />
        <Stat
          label="Per-borrower cap"
          value={<Money atomic={status.data?.perBorrowerCapAtomic} />}
        />
        <Stat label="Global cap" value={<Money atomic={status.data?.globalCapAtomic} />} />
        <Stat
          label="Policy signer"
          value={<span className="mono text-xs">{status.data?.policySigner?.slice(0, 12)}…</span>}
        />
      </section>

      <section className="card">
        <div className="px-5 py-4 border-b border-revalon-line/70 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text)]">
            Polymarket condition allowlist
          </h2>
          <span className="text-xs text-[var(--text-faint)]">
            {conditions.data?.markets?.length ?? 0} active
          </span>
        </div>
        <div className="space-y-2 px-5 pt-4 text-sm text-[var(--text-muted)]">
          <p>
            Portfolio and borrow flows only price CTF positions for{' '}
            <strong className="text-[var(--text)]">active</strong> conditions in this table. After
            the sync job runs, Predexy-backed titles appear here automatically; you can also{' '}
            <strong className="text-[var(--text)]">add conditions manually</strong> (e.g. for
            MockCTF test conditions on Amoy).
          </p>
          <ul className="list-disc space-y-1 pl-5 text-xs text-[var(--text-faint)]">
            <li>
              <strong>Condition ID</strong> — Gnosis Conditional Tokens{' '}
              <span className="mono">prepareCondition</span> hash (bytes32). On Polymarket Gamma,
              each condition exposes <span className="mono">conditionId</span>; see{' '}
              <a
                className="text-[var(--blue)] underline"
                href="https://docs.polymarket.com/developers/gamma-markets-api/get-markets"
                target="_blank"
                rel="noreferrer"
              >
                Polymarket Gamma API
              </a>
              .
            </li>
            <li>
              <strong>Token IDs</strong> — ERC-1155 position identifiers for YES/NO outcomes (large
              integers). Compute from condition + index set per CTF docs, or read from chain /
              subgraph for the parent collection.
            </li>
            <li>
              <strong>Maturity</strong> — unix seconds; used for UI and drift policy. Optional for
              testnet mocks.
            </li>
          </ul>
        </div>
        <div className="grid md:grid-cols-5 gap-2 p-5">
          <Input
            value={conditionId}
            onChange={(e) => setConditionId(e.target.value)}
            placeholder="Condition ID (0x…)"
            className="mono col-span-2"
          />
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Condition title"
          />
          <Input
            value={yesId}
            onChange={(e) => setYesId(e.target.value)}
            placeholder="YES tokenId (numeric)"
            className="mono"
          />
          <Input
            value={noId}
            onChange={(e) => setNoId(e.target.value)}
            placeholder="NO tokenId (numeric)"
            className="mono"
          />
          <Input
            value={maturity}
            onChange={(e) => setMaturity(e.target.value)}
            placeholder="Maturity (unix sec)"
            className="mono col-span-2"
          />
          <Button
            className="col-span-3"
            disabled={upsert.isPending || !conditionId || !yesId || !noId}
            onClick={() =>
              upsert.mutate({
                conditionId,
                title,
                yesTokenId: yesId,
                noTokenId: noId,
                source: 'polymarket',
                status: 'active',
                maturityTs: Number(maturity || 0),
              })
            }
          >
            {upsert.isPending ? 'Saving…' : 'Add / update condition'}
          </Button>
        </div>
        {upsert.error ? (
          <div className="px-5 pb-3">
            <AdminError text={`Upsert condition failed: ${toUserMessage(upsert.error)}`} />
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wider text-[var(--text-faint)]">
              <tr>
                <th className="text-left p-4">Title</th>
                <th className="text-left p-4">Condition</th>
                <th className="text-left p-4">YES token</th>
                <th className="text-left p-4">NO token</th>
                <th className="text-left p-4">Source</th>
                <th className="text-left p-4">Status</th>
                <th className="text-right p-4">Maturity</th>
              </tr>
            </thead>
            <tbody>
              {conditions.data?.markets?.map((m) => (
                <tr key={m.conditionId} className="border-t border-revalon-line/40">
                  <td className="p-4 text-[var(--text)]">{m.title}</td>
                  <td className="p-4 mono text-xs break-all max-w-[140px]">{m.conditionId}</td>
                  <td className="p-4 mono text-xs break-all max-w-[120px]">{m.yesTokenId}</td>
                  <td className="p-4 mono text-xs break-all max-w-[120px]">{m.noTokenId}</td>
                  <td className="p-4 mono">{m.source}</td>
                  <td className="p-4">
                    <span className="pill pill-active">{m.status}</span>
                  </td>
                  <td className="p-4 text-right mono">
                    {m.maturityTs ? new Date(m.maturityTs * 1000).toLocaleDateString() : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="px-5 py-4 border-b border-revalon-line/70 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text)]">Active drift alerts</h2>
          <span className="text-xs text-[var(--text-faint)]">
            {driftAlerts.data?.alerts?.length ?? 0} unresolved
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wider text-[var(--text-faint)]">
              <tr>
                <th className="text-left p-4">Loan</th>
                <th className="text-left p-4">Borrower</th>
                <th className="text-left p-4">Condition</th>
                <th className="text-left p-4">Level</th>
                <th className="text-left p-4">Triggers</th>
                <th className="text-right p-4">When</th>
              </tr>
            </thead>
            <tbody>
              {driftAlerts.data?.alerts?.length ? (
                driftAlerts.data.alerts.map((a, i) => (
                  <tr key={`${a.loanId}-${i}`} className="border-t border-revalon-line/40">
                    <td className="p-4 mono text-xs">{a.loanId.slice(0, 12)}…</td>
                    <td className="p-4 mono text-xs">{a.borrowerAddress.slice(0, 10)}…</td>
                    <td className="p-4 mono text-xs">{a.conditionId.slice(0, 14)}…</td>
                    <td className="p-4">
                      <span className={`pill ${alertPill(a.alertLevel)}`}>{a.alertLevel}</span>
                    </td>
                    <td className="p-4 mono text-xs">
                      {Array.isArray(a.triggerReasons)
                        ? (a.triggerReasons as string[]).join(', ')
                        : JSON.stringify(a.triggerReasons).slice(0, 60)}
                    </td>
                    <td className="p-4 text-right mono text-xs">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-[var(--text-faint)]">
                    No active drift alerts.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card card-padded">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text)]">Category utilisation</h2>
          <span className="text-xs text-[var(--text-faint)]">
            One unified pool · per-category caps from pool_category_state
          </span>
        </div>
        <div className="grid md:grid-cols-3 gap-3 mt-4">
          {categories.data?.categories ? (
            Object.values(categories.data.categories).map((c) => {
              const max = (c.MaxPctBPS / 100).toFixed(0);
              return (
                <div key={c.Category} className="rounded-lg border border-revalon-line/50 p-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-[var(--text)] capitalize">{c.Category}</span>
                    <span className="mono text-xs text-[var(--text-faint)]">cap {max}%</span>
                  </div>
                  <div className="mt-2 h-2 w-full rounded-full bg-revalon-line/30 overflow-hidden">
                    <div
                      className="h-full bg-revalon-500"
                      style={{ width: `${Math.min(100, c.MaxPctBPS / 100)}%` }}
                    />
                  </div>
                  <div className="mono mt-2 text-xs text-[var(--text-faint)]">
                    Outstanding: {c.OutstandingAtomic} (atomic)
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-sm text-[var(--text-faint)]">Loading category state…</div>
          )}
        </div>
      </section>

      <section className="card card-padded">
        <h2 className="text-lg font-semibold text-[var(--text)]">Shadow analyse</h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Run the underwriting decomposition without writing a quote. Useful for verifying
          borrowers&apos; positions before whitelisting conditions.
        </p>
        <div className="mt-4 flex gap-2">
          <Input
            value={analysisAddr}
            onChange={(e) => setAnalysisAddr(e.target.value)}
            placeholder="0x…"
            className="mono min-w-0 flex-1"
          />
          <Button
            variant="ghost"
            disabled={!analysisAddr || shadow.isPending}
            onClick={() => shadow.mutate({ address: analysisAddr, source: 'polymarket' })}
          >
            {shadow.isPending ? 'Analysing…' : 'Analyse'}
          </Button>
        </div>
        {shadow.data && (
          <div className="mt-4 grid md:grid-cols-4 gap-3 text-sm">
            <Stat label="Floor" value={<Money atomic={shadow.data.breakdown.floorAtomic} />} />
            <Stat label="Risk" value={<Money atomic={shadow.data.breakdown.riskAtomic} />} />
            <Stat
              label="Unsupported"
              value={<Money atomic={shadow.data.breakdown.unsupportedAtomic} />}
            />
            <Stat
              label="Borrowable"
              value={<Money atomic={shadow.data.breakdown.borrowableNowAtomic} />}
            />
          </div>
        )}
        {shadow.error ? (
          <AdminError text={`Shadow analyse failed: ${toUserMessage(shadow.error)}`} />
        ) : null}
      </section>

      <section className="card">
        <div className="px-5 py-4 border-b border-revalon-line/70 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-[var(--text)]">Audit events</h2>
          <span className="text-xs text-[var(--text-faint)]">
            {audit.data?.events?.length ?? 0} recent
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase tracking-wider text-[var(--text-faint)]">
              <tr>
                <th className="text-left p-4">Type</th>
                <th className="text-left p-4">Actor</th>
                <th className="text-left p-4">Payload</th>
                <th className="text-right p-4">When</th>
              </tr>
            </thead>
            <tbody>
              {audit.data?.events?.map((e) => (
                <tr key={e.id} className="border-t border-revalon-line/40">
                  <td className="p-4 mono">{e.type}</td>
                  <td className="p-4 mono text-xs">{e.actor}</td>
                  <td className="p-4 mono text-xs">
                    {typeof e.payload === 'string'
                      ? (e.payload as string).slice(0, 80)
                      : JSON.stringify(e.payload).slice(0, 80)}
                  </td>
                  <td className="p-4 text-right mono text-xs">
                    {new Date(e.createdAt * 1000).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function AdminError({ text }: { text: string }) {
  return (
    <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
      {text}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="card card-padded">
      <div className="text-xs uppercase tracking-wider text-[var(--text-faint)]">{label}</div>
      <div className="mt-2 text-lg text-[var(--text)]">{value}</div>
    </div>
  );
}

function alertPill(level: string) {
  if (level === 'red') return 'pill-danger';
  if (level === 'orange') return 'pill-warn';
  if (level === 'yellow') return 'pill-warn';
  return 'pill-active';
}
