'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePortfolio, useRefreshPortfolio } from '@/hooks/usePortfolio';
import { useCreateQuote, useOpenLoan } from '@/hooks/useLoans';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { TxLink } from '@/components/TxLink';
import type { QuoteResponse } from '@revalon/types';
import { parseUSDC, formatUSDC } from '@revalon/types';
import { track } from '@/lib/analytics';

const TERM_OPTIONS = [
  { label: '7 days', secs: 7 * 86400 },
  { label: '14 days', secs: 14 * 86400 },
  { label: '30 days', secs: 30 * 86400 },
  { label: '60 days', secs: 60 * 86400 },
];

export default function BorrowPage() {
  const wallet = useWalletAddress();
  const portfolio = usePortfolio(wallet);
  const refresh = useRefreshPortfolio();
  const createQuote = useCreateQuote();
  const openLoan = useOpenLoan();
  const router = useRouter();

  const [principalInput, setPrincipalInput] = useState('100');
  const [termSecs, setTermSecs] = useState(30 * 86400);
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [submittedTx, setSubmittedTx] = useState<string | null>(null);

  const borrowable = portfolio.data?.breakdown.borrowableNowAtomic ?? '0';
  const borrowableHuman = formatUSDC(borrowable, { decimals: 6 });

  const principalAtomic = useMemo(() => {
    try {
      return parseUSDC(principalInput || '0');
    } catch {
      return '0';
    }
  }, [principalInput]);

  // Distinguish "no positions yet" (need faucet) from "over the cap" (legit
  // protocol limit hit). The original code conflated these and confused users.
  const borrowableBig = BigInt(borrowable || '0');
  const principalBig = BigInt(principalAtomic);
  const noPositions = borrowableBig === 0n;
  const overCap = !noPositions && principalBig > borrowableBig;

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-white">Borrow</h1>
        <p className="text-revalon-300/80 mt-1 max-w-2xl">
          Pick how much USDC you want to draw and a maturity. We&apos;ll quote you a
          fixed origination fee and stream the principal once you submit on-chain.
        </p>
      </header>

      <div className="grid lg:grid-cols-[1.2fr_1fr] gap-6">
        <div className="card card-padded space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white">Loan parameters</h2>
            <button
              className="btn-ghost text-sm"
              disabled={!wallet || refresh.isPending}
              onClick={() => wallet && refresh.mutate(wallet)}
            >
              {refresh.isPending ? 'Refreshing…' : 'Refresh portfolio'}
            </button>
          </div>

          <div>
            <label htmlFor="borrow-principal" className="text-xs text-revalon-300/80 uppercase">
              Principal (USDC)
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="borrow-principal"
                value={principalInput}
                onChange={(e) => setPrincipalInput(e.target.value)}
                inputMode="decimal"
                aria-label="Loan principal in USDC"
                className="flex-1 mono"
              />
              <button
                className="btn-ghost"
                onClick={() => setPrincipalInput(formatUSDC(borrowable, { decimals: 6, commas: false }))}
              >
                Max
              </button>
            </div>
            <div className="mt-1 text-xs text-revalon-300/70">
              Max borrowable: <span className="mono">{borrowableHuman} USDC</span>
              {overCap && (
                <span className="ml-2 text-pink-400">
                  Over cap — your principal exceeds borrowable.
                </span>
              )}
            </div>
            {noPositions && (
              <div className="mt-3 rounded-lg border border-yellow-500/30 bg-yellow-900/10 px-3 py-2 text-sm text-yellow-200/90">
                No eligible positions found.{' '}
                <Link href="/faucet" className="underline font-medium hover:text-yellow-100">
                  Get test positions from the Faucet →
                </Link>{' '}
                then refresh your portfolio.
              </div>
            )}
          </div>

          <div>
            <label className="text-xs text-revalon-300/80 uppercase">Term</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {TERM_OPTIONS.map((t) => (
                <button
                  key={t.secs}
                  onClick={() => setTermSecs(t.secs)}
                  className={`tab ${termSecs === t.secs ? 'is-active' : ''}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="text-sm text-revalon-300/80">
              Active snapshot:{' '}
              <span className="mono">
                {portfolio.data?.snapshotId ? portfolio.data.snapshotId.slice(0, 8) : '— refresh first —'}
              </span>
            </div>
            <button
              className="btn-primary"
              disabled={
                !wallet ||
                !portfolio.data?.snapshotId ||
                overCap ||
                noPositions ||
                createQuote.isPending ||
                BigInt(principalAtomic) <= 0n
              }
              onClick={async () => {
                if (!wallet || !portfolio.data?.snapshotId) return;
                track.quoteRequested({
                  principalUsdc: formatUSDC(principalAtomic, { decimals: 2 }),
                  termDays: Math.round(termSecs / 86400),
                  settlementAsset: 'USDC',
                });
                const result = await createQuote.mutateAsync({
                  borrowerAddress: wallet,
                  snapshotId: portfolio.data.snapshotId,
                  principalAtomic,
                  maturityTs: Math.floor(Date.now() / 1000) + termSecs,
                });
                setQuote(result);
                track.quoteReceived({
                  quoteId: result.quoteId,
                  feeUsdc: formatUSDC(result.feeAtomic, { decimals: 2 }),
                  policyVersion: result.policyVersion,
                });
              }}
            >
              {createQuote.isPending ? 'Quoting…' : 'Get signed quote'}
            </button>
          </div>

          {createQuote.isError && (
            <div className="text-pink-400 text-sm">
              {(createQuote.error as Error).message}
            </div>
          )}
        </div>

        <div className="card card-padded space-y-3">
          <h2 className="text-lg font-semibold text-white">Quote summary</h2>
          {quote ? (
            <>
              <Row label="Quote ID" value={<span className="mono text-xs">{quote.quoteId}</span>} />
              <Row label="Principal" value={<Money atomic={quote.principalAtomic} />} />
              <Row label="Fee" value={<Money atomic={quote.feeAtomic} />} />
              <Row label="Debt at maturity" value={<Money atomic={quote.debtAtMaturityAtomic} />} />
              <Row
                label="Maturity"
                value={
                  <span className="mono text-sm">
                    {new Date(quote.maturityTs * 1000).toLocaleString()}
                  </span>
                }
              />
              <Row
                label="Expires"
                value={
                  <span className="mono text-sm">
                    {new Date(quote.expiresAt * 1000).toLocaleString()}
                  </span>
                }
              />
              <Row label="Policy version" value={<span className="mono">{quote.policyVersion}</span>} />
              <Row label="Settlement" value={<span className="mono">{quote.settlementAsset}</span>} />
              <Row
                label="Borrow base"
                value={<Money atomic={quote.borrowBaseAtomic ?? '0'} />}
              />
              <Row
                label={
                  <span className="inline-flex items-center gap-1">
                    Floor LTV
                    <span
                      className="text-revalon-300/60 cursor-help"
                      title={quote.ltvExplanation || 'Dynamic LTV — recomputed per condition from live market features.'}
                    >
                      ⓘ
                    </span>
                  </span>
                }
                value={
                  <span className="inline-flex items-center gap-2">
                    <span className="mono">{((quote.effectiveLtvBps ?? 0) / 100).toFixed(2)}%</span>
                    <span className="rounded-full bg-revalon-500/15 text-revalon-300 text-[10px] px-2 py-[2px] uppercase tracking-wide">
                      dynamic
                    </span>
                  </span>
                }
              />
              {quote.ltvPerCondition && quote.ltvPerCondition.length > 0 && (
                <details className="rounded-lg border border-revalon-line/60 bg-black/20 px-3 py-2">
                  <summary className="cursor-pointer text-xs text-revalon-300/80 uppercase tracking-wide">
                    Per-condition breakdown ({quote.ltvPerCondition.length})
                  </summary>
                  <ul className="mt-2 space-y-1 text-xs">
                    {quote.ltvPerCondition.map((c) => (
                      <li
                        key={c.conditionId}
                        className="flex items-center justify-between gap-2 border-b border-revalon-line/30 py-1 last:border-0"
                      >
                        <span className="mono text-revalon-300/70 truncate" title={c.conditionId}>
                          {c.conditionId.slice(0, 14)}…
                        </span>
                        <span className="mono text-white shrink-0">
                          {(c.floorLtvBps / 100).toFixed(1)}% / {(c.riskLtvBps / 100).toFixed(1)}%
                        </span>
                        <span className="shrink-0 text-[10px] uppercase tracking-wide">
                          {c.fallbackUsed ? (
                            <span className="text-amber-400">fallback</span>
                          ) : c.hardCapApplied ? (
                            <span className="text-pink-400">capped</span>
                          ) : (
                            <span className="text-revalon-300/60">live</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <div className="pt-3 space-y-3">
                {submittedTx ? (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-200 space-y-2">
                    <div className="flex flex-wrap items-center gap-3">
                      <span>Loan submitted on-chain.</span>
                      <TxLink hash={submittedTx} variant="pill" label="View on Polygonscan" />
                    </div>
                    <div className="text-xs text-revalon-300/70">
                      Reconciler picks up the <span className="mono">LoanOpened</span> event within
                      ~10 blocks, after which it appears in /loans.
                    </div>
                    <div className="flex gap-2 pt-1">
                      <button
                        className="btn-primary"
                        onClick={() => router.push('/loans')}
                      >
                        Go to my loans →
                      </button>
                      <button
                        className="btn-ghost"
                        onClick={() => {
                          setQuote(null);
                          setSubmittedTx(null);
                        }}
                      >
                        Open another loan
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    className="btn-primary block w-full text-center"
                    disabled={!wallet || openLoan.isPending}
                    onClick={async () => {
                      if (!wallet || !quote) return;
                      try {
                        const tx = await openLoan.mutateAsync({ quote, borrower: wallet });
                        setSubmittedTx(tx);
                      } catch {
                        // surface via openLoan.error below
                      }
                    }}
                  >
                    {openLoan.isPending
                      ? 'Awaiting wallet…'
                      : 'Submit on-chain (RelayLoanManager.openLoan)'}
                  </button>
                )}

                {openLoan.error && !submittedTx && (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm text-rose-200">
                    Submission failed:{' '}
                    {openLoan.error instanceof Error
                      ? openLoan.error.message
                      : 'unknown error'}
                  </div>
                )}

                {!submittedTx && (
                  <p className="text-xs text-revalon-300/70">
                    Step 1 — approve <span className="mono">RelayVault</span> as your CTF
                    operator (one-time, skipped if already approved). Step 2 — call{' '}
                    <span className="mono">RelayLoanManager.openLoan(quote, sig, bundle)</span>{' '}
                    so it can verify the EIP-712 signature, pull collateral into the vault,
                    and disburse pUSD to your wallet.
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="text-sm text-revalon-300/70">
              Quotes are signed by the policy signer (KMS in production). Each quote is
              single-use and binds your portfolio snapshot, principal, fee, and maturity
              into one EIP-712 typed message.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-revalon-line/50 py-2 last:border-0">
      <span className="text-revalon-300/80 text-sm">{label}</span>
      <span className="text-white">{value}</span>
    </div>
  );
}
