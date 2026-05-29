'use client';

import { useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import {
  useActiveDriftAlerts,
  useAdminAccess,
  useAllowlistConditions,
  useAuditEvents,
  useCategoryUtilisation,
  useShadowAnalyse,
  useSystemStatus,
  useUpsertMarket,
} from '@/hooks/useAdmin';
import { useLoansModel } from '@/hooks/useLoanModel';
import { useWalletAddress, useWalletAddresses } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Lock, Shield } from 'lucide-react';
import { TestnetTools } from '@/components/admin/TestnetTools';
import { InviteManager } from '@/components/admin/InviteManager';
import { isAdminWallet, isTestnet } from '@/lib/network';
import { toUserMessage } from '@/lib/api-errors';
import { surfacePremium } from '@/lib/chrome';

function shortAddr(a?: string | null): string {
  if (!a) return '—';
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

/**
 * Route guard. Two ways to pass, both consistent with the Go API:
 *   1. Fast path — a connected/linked wallet is on the client allowlist
 *      (NEXT_PUBLIC_ADMIN_WALLET_ADDRESSES). Instant, no flicker.
 *   2. Authoritative path — the API authorises this session (useAdminAccess
 *      probes /admin/system-status). This works even when the client env isn't
 *      set, so admin is never blocked by a missing/duplicated frontend var.
 */
export default function AdminPage() {
  const { login } = usePrivy();
  const wallets = useWalletAddresses();
  const envMatch = wallets.find((w) => isAdminWallet(w));
  const access = useAdminAccess();

  if (envMatch || access.isAdmin) {
    return <AdminConsole />;
  }

  return <AdminGate wallet={wallets[0]} access={access} onConnect={() => login()} />;
}

function AdminGate({
  wallet,
  access,
  onConnect,
}: {
  wallet?: string;
  access: ReturnType<typeof useAdminAccess>;
  onConnect: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center">
      <div className={`${surfacePremium} p-6 sm:p-8`}>
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--text-faint)] ring-1 ring-[color-mix(in_srgb,var(--text)_6%,transparent)]">
          {access.checking || !access.ready ? (
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
          ) : (
            <Lock className="h-5 w-5" aria-hidden />
          )}
        </div>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight text-[var(--text)]">
          Admin access only
        </h1>

        {!access.ready || access.checking ? (
          <p className="mt-3 text-sm text-[var(--text-muted)]">Verifying admin access…</p>
        ) : access.needsAuth ? (
          <>
            <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
              This console is restricted to the Revalon admin wallet. Connect that wallet to
              continue.
            </p>
            <Button className="mt-5 rounded-full" onClick={onConnect}>
              Connect admin wallet
            </Button>
          </>
        ) : access.otherError ? (
          <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
            Couldn’t verify admin access right now. Refresh and try again.
          </p>
        ) : (
          <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
            The connected wallet{' '}
            <span className="font-mono text-[var(--text)]">{shortAddr(wallet)}</span> is not an
            admin wallet. Sign in with the admin wallet (the one on{' '}
            <code className="font-mono">ADMIN_WALLET_ADDRESSES</code>) to access this area.
          </p>
        )}
      </div>
    </div>
  );
}

function AdminConsole() {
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
      <header className="reveal-section reveal-d-1 space-y-1.5">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
          <Shield
            className="h-6 w-6 shrink-0 text-[var(--text-muted)]"
            strokeWidth={1.75}
            aria-hidden
          />
          Admin
        </h1>
        <p className="text-sm text-[var(--text-muted)]">
          Operational console — invites, status, allowlist, drift, audit, shadow analyses.
        </p>
      </header>

      {isTestnet() ? <TestnetTools loans={adminLoans} /> : null}

      {status.error ? <AdminError text={`System status: ${toUserMessage(status.error)}`} /> : null}
      {conditions.error ? (
        <AdminError text={`Allowlist: ${toUserMessage(conditions.error)}`} />
      ) : null}
      {audit.error ? <AdminError text={`Audit events: ${toUserMessage(audit.error)}`} /> : null}

      {/* System status */}
      <section className="reveal-section reveal-d-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Mode"
          value={
            <Badge
              variant="default"
              className="rounded-full border-[var(--line)] bg-[var(--surface)] font-normal normal-case tracking-normal"
            >
              {status.data?.mode || '—'}
            </Badge>
          }
        />
        <Stat
          label="Policy version"
          value={<span className="font-mono">{status.data?.policyVersion}</span>}
        />
        <Stat
          label="LTV floor · PM"
          value={
            <span className="font-mono">{((status.data?.ltvFloorBps ?? 0) / 100).toFixed(2)}%</span>
          }
        />
        <Stat
          label="LTV risk · PM"
          value={
            <span className="font-mono">{((status.data?.ltvRiskBps ?? 0) / 100).toFixed(2)}%</span>
          }
        />
        <Stat
          label="LTV floor · Kalshi"
          value={
            <span className="font-mono">
              {((status.data?.ltvKalshiFloorBps ?? 0) / 100).toFixed(2)}%
            </span>
          }
        />
        <Stat
          label="Per-borrower cap"
          value={<Money variant="stat" atomic={status.data?.perBorrowerCapAtomic} />}
        />
        <Stat
          label="Global cap"
          value={<Money variant="stat" atomic={status.data?.globalCapAtomic} />}
        />
        <Stat
          label="Policy signer"
          value={
            <span className="font-mono text-xs">{status.data?.policySigner?.slice(0, 12)}…</span>
          }
        />
      </section>

      {/* Beta invites — frictionless generate + share */}
      <InviteManager />

      {/* Allowlist */}
      <Card className={`reveal-section reveal-d-3 ${surfacePremium} overflow-hidden`}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-4">
          <CardTitle className="text-base font-medium">Polymarket condition allowlist</CardTitle>
          <span className="text-xs text-[var(--text-faint)]">
            {conditions.data?.markets?.length ?? 0} active
          </span>
        </CardHeader>
        <CardContent className="space-y-4 px-5 py-4">
          <p className="text-sm leading-relaxed text-[var(--text-muted)]">
            Portfolio and borrow flows only price CTF positions for{' '}
            <strong className="text-[var(--text)]">active</strong> conditions here. Synced titles
            appear automatically; you can also add conditions manually (e.g. MockCTF test conditions
            on Amoy).
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <Input
              value={conditionId}
              onChange={(e) => setConditionId(e.target.value)}
              placeholder="Condition ID (0x…)"
              className="mono sm:col-span-2"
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
              className="mono sm:col-span-2"
            />
            <Button
              className="rounded-full sm:col-span-3"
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
            <AdminError text={`Upsert condition failed: ${toUserMessage(upsert.error)}`} />
          ) : null}
        </CardContent>
        <ScrollTable>
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-y border-[var(--line)] bg-[var(--surface)] text-left text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                <th className="p-4">Title</th>
                <th className="p-4">Condition</th>
                <th className="p-4">YES token</th>
                <th className="p-4">NO token</th>
                <th className="p-4">Source</th>
                <th className="p-4">Status</th>
                <th className="p-4 text-right">Maturity</th>
              </tr>
            </thead>
            <tbody>
              {conditions.data?.markets?.map((m) => (
                <tr key={m.conditionId} className="border-t border-[var(--line)]">
                  <td className="p-4 text-[var(--text)]">{m.title}</td>
                  <td className="max-w-[140px] break-all p-4 font-mono text-xs">{m.conditionId}</td>
                  <td className="max-w-[120px] break-all p-4 font-mono text-xs">{m.yesTokenId}</td>
                  <td className="max-w-[120px] break-all p-4 font-mono text-xs">{m.noTokenId}</td>
                  <td className="p-4 font-mono">{m.source}</td>
                  <td className="p-4">
                    <Badge
                      variant="success"
                      className="rounded-full font-normal normal-case tracking-normal"
                    >
                      {m.status}
                    </Badge>
                  </td>
                  <td className="p-4 text-right font-mono text-xs">
                    {m.maturityTs ? new Date(m.maturityTs * 1000).toLocaleDateString() : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      </Card>

      {/* Drift alerts */}
      <Card className={`reveal-section reveal-d-4 ${surfacePremium} overflow-hidden`}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-4">
          <CardTitle className="text-base font-medium">Active drift alerts</CardTitle>
          <span className="text-xs text-[var(--text-faint)]">
            {driftAlerts.data?.alerts?.length ?? 0} unresolved
          </span>
        </CardHeader>
        <ScrollTable>
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface)] text-left text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                <th className="p-4">Loan</th>
                <th className="p-4">Borrower</th>
                <th className="p-4">Condition</th>
                <th className="p-4">Level</th>
                <th className="p-4">Triggers</th>
                <th className="p-4 text-right">When</th>
              </tr>
            </thead>
            <tbody>
              {driftAlerts.data?.alerts?.length ? (
                driftAlerts.data.alerts.map((a, i) => (
                  <tr key={`${a.loanId}-${i}`} className="border-t border-[var(--line)]">
                    <td className="p-4 font-mono text-xs">{a.loanId.slice(0, 12)}…</td>
                    <td className="p-4 font-mono text-xs">{a.borrowerAddress.slice(0, 10)}…</td>
                    <td className="p-4 font-mono text-xs">{a.conditionId.slice(0, 14)}…</td>
                    <td className="p-4">
                      <AlertBadge level={a.alertLevel} />
                    </td>
                    <td className="p-4 font-mono text-xs">
                      {Array.isArray(a.triggerReasons)
                        ? (a.triggerReasons as string[]).join(', ')
                        : JSON.stringify(a.triggerReasons).slice(0, 60)}
                    </td>
                    <td className="p-4 text-right font-mono text-xs">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-sm text-[var(--text-faint)]">
                    No active drift alerts.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </ScrollTable>
      </Card>

      {/* Category utilisation */}
      <Card className={`reveal-section reveal-d-5 ${surfacePremium}`}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-4">
          <CardTitle className="text-base font-medium">Category utilisation</CardTitle>
          <span className="text-xs text-[var(--text-faint)]">
            Per-category caps · one unified pool
          </span>
        </CardHeader>
        <CardContent className="grid gap-3 px-5 py-4 sm:grid-cols-2 lg:grid-cols-3">
          {categories.data?.categories ? (
            Object.values(categories.data.categories).map((c) => {
              const max = (c.MaxPctBPS / 100).toFixed(0);
              return (
                <div key={c.Category} className="rounded-xl border border-[var(--line)] p-3">
                  <div className="flex items-center justify-between text-sm">
                    <span className="capitalize text-[var(--text)]">{c.Category}</span>
                    <span className="font-mono text-xs text-[var(--text-faint)]">cap {max}%</span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                    <div
                      className="h-full rounded-full bg-[var(--green)]"
                      style={{ width: `${Math.min(100, c.MaxPctBPS / 100)}%` }}
                    />
                  </div>
                  <div className="mt-2 font-mono text-xs text-[var(--text-faint)]">
                    Outstanding: {c.OutstandingAtomic} (atomic)
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-sm text-[var(--text-faint)]">Loading category state…</div>
          )}
        </CardContent>
      </Card>

      {/* Shadow analyse */}
      <Card className={`reveal-section reveal-d-6 ${surfacePremium}`}>
        <CardHeader className="border-b border-[var(--line)] py-4">
          <CardTitle className="text-base font-medium">Shadow analyse</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 px-5 py-4">
          <p className="text-sm text-[var(--text-muted)]">
            Run the underwriting decomposition without writing a quote — useful for verifying a
            borrower&apos;s positions before whitelisting conditions.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={analysisAddr}
              onChange={(e) => setAnalysisAddr(e.target.value)}
              placeholder="0x…"
              className="mono min-w-0 flex-1"
            />
            <Button
              variant="secondary"
              className="rounded-full"
              disabled={!analysisAddr || shadow.isPending}
              onClick={() => shadow.mutate({ address: analysisAddr, source: 'polymarket' })}
            >
              {shadow.isPending ? 'Analysing…' : 'Analyse'}
            </Button>
          </div>
          {shadow.data && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat
                label="Floor"
                value={<Money variant="stat" atomic={shadow.data.breakdown.floorAtomic} />}
              />
              <Stat
                label="Risk"
                value={<Money variant="stat" atomic={shadow.data.breakdown.riskAtomic} />}
              />
              <Stat
                label="Unsupported"
                value={<Money variant="stat" atomic={shadow.data.breakdown.unsupportedAtomic} />}
              />
              <Stat
                label="Borrowable"
                value={<Money variant="stat" atomic={shadow.data.breakdown.borrowableNowAtomic} />}
              />
            </div>
          )}
          {shadow.error ? (
            <AdminError text={`Shadow analyse failed: ${toUserMessage(shadow.error)}`} />
          ) : null}
        </CardContent>
      </Card>

      {/* Audit events */}
      <Card className={`reveal-section reveal-d-6 ${surfacePremium} overflow-hidden`}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] py-4">
          <CardTitle className="text-base font-medium">Audit events</CardTitle>
          <span className="text-xs text-[var(--text-faint)]">
            {audit.data?.events?.length ?? 0} recent
          </span>
        </CardHeader>
        <ScrollTable>
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface)] text-left text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                <th className="p-4">Type</th>
                <th className="p-4">Actor</th>
                <th className="p-4">Payload</th>
                <th className="p-4 text-right">When</th>
              </tr>
            </thead>
            <tbody>
              {audit.data?.events?.map((e) => (
                <tr key={e.id} className="border-t border-[var(--line)]">
                  <td className="p-4 font-mono">{e.type}</td>
                  <td className="p-4 font-mono text-xs">{e.actor}</td>
                  <td className="p-4 font-mono text-xs">
                    {typeof e.payload === 'string'
                      ? (e.payload as string).slice(0, 80)
                      : JSON.stringify(e.payload).slice(0, 80)}
                  </td>
                  <td className="p-4 text-right font-mono text-xs">
                    {new Date(e.createdAt * 1000).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      </Card>
    </div>
  );
}

function ScrollTable({ children }: { children: React.ReactNode }) {
  return <div className="overflow-x-auto">{children}</div>;
}

function AdminError({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
      {text}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-4">
        <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
          {label}
        </p>
        <div className="mt-1.5 text-[var(--text)] tabular-nums">{value}</div>
      </CardContent>
    </Card>
  );
}

function AlertBadge({ level }: { level: string }) {
  const styles =
    level === 'red'
      ? 'border-rose-500/40 bg-rose-500/15 text-rose-100'
      : level === 'orange' || level === 'yellow'
        ? 'border-amber-500/40 bg-amber-500/15 text-amber-100'
        : 'border-[var(--line)] bg-[var(--surface)]';
  return (
    <Badge className={`rounded-full font-normal normal-case tracking-normal ${styles}`}>
      {level}
    </Badge>
  );
}
