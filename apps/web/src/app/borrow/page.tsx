'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePortfolio } from '@/hooks/usePortfolio';
import { useCreateQuote, useOpenLoan } from '@/hooks/useLoans';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { TxLink } from '@/components/TxLink';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { CircleHelp, HandCoins } from 'lucide-react';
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
  const createQuote = useCreateQuote();
  const openLoan = useOpenLoan();
  const router = useRouter();

  const [principalInput, setPrincipalInput] = useState('100');
  const [termSecs, setTermSecs] = useState(30 * 86400);
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [submittedTx, setSubmittedTx] = useState<string | null>(null);
  const [ltvDialogOpen, setLtvDialogOpen] = useState(false);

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
        <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
          <HandCoins className="h-8 w-8 shrink-0 text-[var(--text-muted)]" aria-hidden />
          Borrow
        </h1>
        <p className="text-revalon-300/80 mt-1 max-w-2xl">
          Pick how much USDC you want to draw and a maturity. We&apos;ll quote you a fixed
          origination fee and stream the principal once you submit on-chain.
        </p>
      </header>

      <div className="grid lg:grid-cols-[1.2fr_1fr] gap-6">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-lg text-[var(--text)]">Loan parameters</CardTitle>
            {portfolio.isFetching && !portfolio.isPending ? (
              <span className="text-[11px] text-[var(--text-faint)]" aria-live="polite">
                Updating borrow base…
              </span>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-5 p-5 pt-0">
            <div>
              <Label htmlFor="borrow-principal" className="text-xs text-revalon-300/80 uppercase">
                Principal (USDC)
              </Label>
              <div className="mt-1 flex gap-2">
                <Input
                  id="borrow-principal"
                  value={principalInput}
                  onChange={(e) => setPrincipalInput(e.target.value)}
                  inputMode="decimal"
                  aria-label="Loan principal in USDC"
                  className="min-w-0 flex-1 mono"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setPrincipalInput(formatUSDC(borrowable, { decimals: 6, commas: false }))
                  }
                >
                  Max
                </Button>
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
              <Label htmlFor="borrow-term" className="text-xs text-revalon-300/80 uppercase">
                Term
              </Label>
              <Select value={String(termSecs)} onValueChange={(v) => setTermSecs(Number(v))}>
                <SelectTrigger id="borrow-term" className="mt-2 w-full max-w-xs">
                  <SelectValue placeholder="Select term" />
                </SelectTrigger>
                <SelectContent>
                  {TERM_OPTIONS.map((t) => (
                    <SelectItem key={t.secs} value={String(t.secs)}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between">
              <div className="text-sm text-revalon-300/80">
                Active snapshot:{' '}
                <span className="mono">
                  {portfolio.data?.snapshotId
                    ? portfolio.data.snapshotId.slice(0, 8)
                    : '— refresh first —'}
                </span>
              </div>
              <Button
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
              </Button>
            </div>

            {createQuote.isError && (
              <div className="text-pink-400 text-sm">{(createQuote.error as Error).message}</div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-lg text-[var(--text)]">Quote summary</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 p-5 pt-0">
            {quote ? (
              <>
                <Row
                  label="Quote ID"
                  value={<span className="mono text-xs">{quote.quoteId}</span>}
                />
                <Row label="Principal" value={<Money atomic={quote.principalAtomic} />} />
                <Row label="Fee" value={<Money atomic={quote.feeAtomic} />} />
                <Row
                  label="Debt at maturity"
                  value={<Money atomic={quote.debtAtMaturityAtomic} />}
                />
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
                <Row
                  label="Policy version"
                  value={<span className="mono">{quote.policyVersion}</span>}
                />
                <Row
                  label="Settlement"
                  value={<span className="mono">{quote.settlementAsset}</span>}
                />
                <Row label="Borrow base" value={<Money atomic={quote.borrowBaseAtomic ?? '0'} />} />
                <Row
                  label={
                    <span className="inline-flex items-center gap-1">
                      Floor LTV
                      <button
                        type="button"
                        className="inline-flex rounded-md p-0.5 text-revalon-300/70 outline-none hover:text-[var(--text)] focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40"
                        aria-label="About floor LTV"
                        onClick={() => setLtvDialogOpen(true)}
                      >
                        <CircleHelp className="h-4 w-4" aria-hidden />
                      </button>
                    </span>
                  }
                  value={
                    <span className="inline-flex items-center gap-2">
                      <span className="mono">
                        {((quote.effectiveLtvBps ?? 0) / 100).toFixed(2)}%
                      </span>
                      <span className="rounded-full bg-revalon-500/15 text-revalon-300 text-[10px] px-2 py-[2px] uppercase tracking-wide">
                        dynamic
                      </span>
                    </span>
                  }
                />
                {quote.ltvPerCondition && quote.ltvPerCondition.length > 0 && (
                  <Collapsible className="rounded-lg border border-revalon-line/60 bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-3 py-2">
                    <CollapsibleTrigger className="px-0 py-1 font-normal normal-case tracking-normal text-revalon-300/80 hover:bg-transparent">
                      Per-condition breakdown ({quote.ltvPerCondition.length})
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="space-y-1 border-t border-revalon-line/40 pt-2 text-xs">
                        {quote.ltvPerCondition.map((c) => (
                          <li
                            key={c.conditionId}
                            className="flex items-center justify-between gap-2 border-b border-revalon-line/30 py-1 last:border-0"
                          >
                            <span
                              className="mono text-revalon-300/70 truncate"
                              title={c.conditionId}
                            >
                              {c.conditionId.slice(0, 14)}…
                            </span>
                            <span className="mono shrink-0 text-[var(--text)]">
                              {(c.floorLtvBps / 100).toFixed(1)}% /{' '}
                              {(c.riskLtvBps / 100).toFixed(1)}%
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
                    </CollapsibleContent>
                  </Collapsible>
                )}
                <div className="pt-3 space-y-3">
                  {submittedTx ? (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-200 space-y-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <span>Loan submitted on-chain.</span>
                        <TxLink hash={submittedTx} variant="pill" label="View on Polygonscan" />
                      </div>
                      <div className="text-xs text-revalon-300/70">
                        Reconciler picks up the <span className="mono">LoanOpened</span> event
                        within ~10 blocks, after which it appears in /loans.
                      </div>
                      <div className="flex gap-2 pt-1">
                        <Button type="button" onClick={() => router.push('/loans')}>
                          Go to my loans →
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            setQuote(null);
                            setSubmittedTx(null);
                          }}
                        >
                          Open another loan
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      className="w-full"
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
                    </Button>
                  )}

                  {openLoan.error && !submittedTx && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm text-rose-200">
                      Submission failed:{' '}
                      {openLoan.error instanceof Error ? openLoan.error.message : 'unknown error'}
                    </div>
                  )}

                  {!submittedTx && (
                    <p className="text-xs text-revalon-300/70">
                      Step 1 — approve <span className="mono">RelayVault</span> as your CTF operator
                      (one-time, skipped if already approved). Step 2 — call{' '}
                      <span className="mono">RelayLoanManager.openLoan(quote, sig, bundle)</span> so
                      it can verify the EIP-712 signature, pull collateral into the vault, and
                      disburse pUSD to your wallet.
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="text-sm text-revalon-300/70">
                Quotes are signed by the policy signer (KMS in production). Each quote is single-use
                and binds your portfolio snapshot, principal, fee, and maturity into one EIP-712
                typed message.
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={ltvDialogOpen} onOpenChange={setLtvDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dynamic floor LTV</DialogTitle>
            <DialogDescription className="text-revalon-300/90">
              {quote?.ltvExplanation ||
                'Floor and risk LTV are recomputed per condition from live market features (Predexy-backed dynamic engine).'}
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-revalon-line/50 py-2 last:border-0">
      <span className="text-revalon-300/80 text-sm">{label}</span>
      <span className="text-[var(--text)]">{value}</span>
    </div>
  );
}
