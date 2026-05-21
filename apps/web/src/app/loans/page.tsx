'use client';

import Link from 'next/link';
import { FileText } from 'lucide-react';
import { useLoans } from '@/hooks/useLoans';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { healthColor } from '@/lib/health-color';
import type { LoanState } from '@revalon/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { surfacePremium } from '@/lib/chrome';
import { configuredChainLabel } from '@/lib/network';
import { PendingOpenBanner } from '@/components/PendingOpenBanner';
import { HexDisplay } from '@/components/HexDisplay';

export default function LoansPage() {
  const wallet = useWalletAddress();
  const loans = useLoans(wallet);
  const loanRows = loans.data?.loans ?? [];
  const pendingOpens = loans.data?.pendingOpens ?? [];
  const showEmptyBook = loans.isFetched && loanRows.length === 0 && pendingOpens.length === 0;

  return (
    <div className="space-y-10 pb-20">
      <section className="reveal-section reveal-d-1 space-y-3">
        <p className="eyebrow">{configuredChainLabel()}</p>
        <h1 className="flex flex-wrap items-center gap-3 text-4xl font-semibold tracking-tight text-[var(--text)] md:text-5xl">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface)] text-[var(--text-muted)] ring-1 ring-[color-mix(in_srgb,var(--text)_8%,transparent)]">
            <FileText className="h-6 w-6" strokeWidth={1.75} aria-hidden />
          </span>
          Your loans
        </h1>
        <p className="max-w-2xl text-[15px] leading-relaxed text-[var(--text-muted)]">
          Active and historical loans for{' '}
          {wallet ? (
            <HexDisplay value={wallet} head={6} tail={4} className="text-[var(--text)]" />
          ) : (
            <span>— connect wallet —</span>
          )}
          .
        </p>
      </section>

      <Card className={`reveal-section reveal-d-2 ${surfacePremium} overflow-hidden`}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] pb-4">
          <CardTitle className="text-lg font-semibold tracking-tight">Loan book</CardTitle>
          {loanRows.length > 0 || pendingOpens.length > 0 ? (
            <Badge
              variant="default"
              className="rounded-full border-[var(--line)] bg-[var(--surface)] font-mono text-[11px]"
            >
              {[
                loanRows.length > 0
                  ? `${loanRows.length} loan${loanRows.length === 1 ? '' : 's'}`
                  : null,
                pendingOpens.length > 0 ? `${pendingOpens.length} confirming` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Badge>
          ) : null}
        </CardHeader>
        <CardContent className="px-0 pb-0 pt-0">
          {pendingOpens.length > 0 ? (
            <div className="border-b border-[var(--line)] px-6 py-5">
              <PendingOpenBanner items={pendingOpens} />
            </div>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="eyebrow border-b border-[var(--line)] bg-[var(--surface)] text-left">
                  <th className="px-6 py-4 font-medium">Loan</th>
                  <th className="px-6 py-4 text-right font-medium">Principal</th>
                  <th className="px-6 py-4 text-right font-medium">Outstanding</th>
                  <th className="px-6 py-4 text-right font-medium">Fee</th>
                  <th className="px-6 py-4 text-right font-medium">Maturity</th>
                  <th className="px-6 py-4 text-right font-medium">Health</th>
                  <th className="px-6 py-4 text-right font-medium">Status</th>
                  <th className="px-6 py-4 text-right font-medium" />
                </tr>
              </thead>
              <tbody>
                {loanRows.map((loan) => (
                  <tr
                    key={loan.loanId}
                    className="border-t border-[var(--line)] transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_55%,transparent)]"
                  >
                    <td className="px-6 py-5">
                      <HexDisplay
                        value={loan.loanId}
                        head={8}
                        tail={6}
                        className="font-medium text-[var(--text)]"
                      />
                      <div className="mt-1 text-[11px] text-[var(--text-faint)]">
                        Opened {new Date(loan.openedAt * 1000).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="px-6 py-5 text-right">
                      <Money atomic={loan.principalAtomic} />
                    </td>
                    <td className="px-6 py-5 text-right">
                      <Money atomic={loan.outstandingDebtAtomic} />
                    </td>
                    <td className="px-6 py-5 text-right">
                      <Money atomic={loan.feeAtomic} />
                    </td>
                    <td className="px-6 py-5 text-right font-mono text-[13px] text-[var(--text-muted)]">
                      {new Date(loan.maturityTs * 1000).toLocaleDateString()}
                    </td>
                    <td
                      className={`px-6 py-5 text-right font-mono text-[13px] ${healthColor(loan.healthFactor)}`}
                    >
                      {loan.healthFactor}
                    </td>
                    <td className="px-6 py-5 text-right">
                      <StatePill state={loan.state} />
                    </td>
                    <td className="px-6 py-5 text-right">
                      <Button variant="ghost" size="sm" className="rounded-full" asChild>
                        <Link href={`/loans/${loan.loanId}`}>Open</Link>
                      </Button>
                    </td>
                  </tr>
                ))}
                {showEmptyBook ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-16 text-center">
                      <p className="text-[var(--text-muted)]">
                        No loans yet — your borrow journey starts here.
                      </p>
                      <div className="mt-6 flex flex-wrap justify-center gap-3">
                        <Button className="rounded-full px-7" asChild>
                          <Link href="/borrow">Request a quote</Link>
                        </Button>
                        <Button variant="secondary" className="rounded-full px-7" asChild>
                          <Link href="/faucet">Get test positions</Link>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function StatePill({ state }: { state: LoanState }) {
  switch (state) {
    case 'closed_repaid':
      return (
        <Badge variant="success" className="rounded-full">
          Repaid
        </Badge>
      );
    case 'closed_liquidated':
      return (
        <Badge className="rounded-full border-rose-500/40 bg-rose-500/15 text-rose-100">
          Liquidated
        </Badge>
      );
    case 'liquidation_planned':
      return (
        <Badge variant="warning" className="rounded-full">
          Liquidating
        </Badge>
      );
    case 'pending':
      return (
        <Badge variant="warning" className="rounded-full">
          Pending
        </Badge>
      );
    default:
      return (
        <Badge variant="default" className="rounded-full">
          Active
        </Badge>
      );
  }
}
