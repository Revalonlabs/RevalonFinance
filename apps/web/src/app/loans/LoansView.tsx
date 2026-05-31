'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { ChevronRight, FileText } from 'lucide-react';
import { useLoans } from '@/hooks/useLoans';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { healthColor } from '@/lib/health-color';
import type { Loan, LoanState } from '@revalon/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { PageChrome } from '@/components/layout/PageChrome';
import { TooltipProvider } from '@/components/ui/tooltip';
import { surfacePremium } from '@/lib/chrome';
import { PendingOpenBanner } from '@/components/PendingOpenBanner';
import { HexDisplay } from '@/components/HexDisplay';

const LOANS_COPY = {
  about:
    'Every loan you have opened against your positions — active, repaid, and liquidated. Tap any loan to view details or repay.',
  health:
    'How safe a loan is. Above 1.0 is healthy; closer to 1.0 means collateral value is near the amount owed.',
  outstanding: 'Amount still owed, including fees. This is what you repay to close the loan.',
} as const;

const ACTIVE_STATES: ReadonlyArray<LoanState> = [
  'active',
  'overdue',
  'liquidation_planned',
  'liquidation_pending',
  'pending',
];

function dateShort(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function LoansView() {
  const wallet = useWalletAddress();
  const loans = useLoans(wallet);
  const loanRows = useMemo(() => loans.data?.loans ?? [], [loans.data?.loans]);
  const pendingOpens = loans.data?.pendingOpens ?? [];
  const showEmptyBook = loans.isFetched && loanRows.length === 0 && pendingOpens.length === 0;

  const activeLoans = useMemo(
    () => loanRows.filter((l) => ACTIVE_STATES.includes(l.state)),
    [loanRows],
  );
  const closedLoans = useMemo(
    () => loanRows.filter((l) => !ACTIVE_STATES.includes(l.state)),
    [loanRows],
  );

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-8 pb-4">
        <PageChrome
          className="reveal-section reveal-d-1"
          icon={
            <FileText
              className="h-6 w-6 shrink-0 text-[var(--text-muted)]"
              strokeWidth={1.75}
              aria-hidden
            />
          }
          title="Loans"
          description="Your active and past loans — tap to view or repay."
          aboutLabel="About loans"
          aboutContent={LOANS_COPY.about}
          actions={
            <Button size="sm" className="rounded-full px-4" asChild>
              <Link href="/borrow">Borrow</Link>
            </Button>
          }
        />

        {pendingOpens.length > 0 ? (
          <section className="reveal-section reveal-d-2">
            <Card className={surfacePremium}>
              <CardContent className="p-4">
                <PendingOpenBanner items={pendingOpens} />
              </CardContent>
            </Card>
          </section>
        ) : null}

        {showEmptyBook ? (
          <section className="reveal-section reveal-d-2">
            <Card className={surfacePremium}>
              <CardContent className="px-6 py-14 text-center">
                <FileText
                  className="mx-auto mb-4 h-8 w-8 text-[var(--text-faint)]"
                  strokeWidth={1.5}
                  aria-hidden
                />
                <p className="text-sm text-[var(--text-muted)]">No loans yet.</p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  <Button className="rounded-full px-6" asChild>
                    <Link href="/borrow">Borrow USDC</Link>
                  </Button>
                  <Button variant="secondary" className="rounded-full px-6" asChild>
                    <Link href="/faucet">Get test positions</Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>
        ) : null}

        {activeLoans.length > 0 ? (
          <section className="reveal-section reveal-d-2 space-y-3">
            <div className="flex items-center gap-2 px-1">
              <h2 className="text-sm font-medium text-[var(--text)]">Active</h2>
              <Badge
                variant="default"
                className="rounded-full border-[var(--line)] bg-[var(--surface)] font-normal normal-case tracking-normal"
              >
                {activeLoans.length}
              </Badge>
            </div>
            <LoanList loans={activeLoans} />
          </section>
        ) : null}

        {closedLoans.length > 0 ? (
          <Collapsible
            defaultOpen={activeLoans.length === 0}
            className="reveal-section reveal-d-3 space-y-3"
          >
            <CollapsibleTrigger
              showChevron={false}
              className="group flex w-full items-center gap-2 px-1 text-left"
            >
              <h2 className="text-sm font-medium text-[var(--text-muted)]">History</h2>
              <Badge
                variant="default"
                className="rounded-full border-[var(--line)] bg-[var(--surface)] font-normal normal-case tracking-normal"
              >
                {closedLoans.length}
              </Badge>
              <ChevronRight className="h-4 w-4 text-[var(--text-faint)] transition-transform group-data-[state=open]:rotate-90" />
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-3">
              <LoanList loans={closedLoans} muted />
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

function LoanList({ loans, muted }: { loans: Loan[]; muted?: boolean }) {
  return (
    <>
      {/* Mobile: tappable cards */}
      <ul className="space-y-3 md:hidden">
        {loans.map((loan) => (
          <li key={loan.loanId}>
            <Link
              href={`/loans/${loan.loanId}`}
              className={`block rounded-2xl border border-[color-mix(in_srgb,var(--text)_7%,transparent)] bg-[var(--bg-elevated)] p-4 transition-colors active:bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] ${muted ? 'opacity-90' : ''}`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text)]">
                    <Money variant="stat" atomic={loan.outstandingDebtAtomic} />
                  </p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                    Due {dateShort(loan.maturityTs)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatePill state={loan.state} />
                  <ChevronRight className="h-4 w-4 text-[var(--text-faint)]" aria-hidden />
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-[var(--line)] pt-3 text-xs text-[var(--text-muted)]">
                <span>
                  Principal <Money atomic={loan.principalAtomic} className="text-[var(--text)]" />
                </span>
                <span className={`tabular-nums ${healthColor(loan.healthFactor)}`}>
                  HF {loan.healthFactor}
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>

      {/* Desktop: table */}
      <Card className={`hidden overflow-hidden md:block ${surfacePremium}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[var(--line)] bg-[var(--surface)] text-left text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
                <th className="px-5 py-3">Loan</th>
                <th className="px-5 py-3 text-right">Outstanding</th>
                <th className="px-5 py-3 text-right">Principal</th>
                <th className="px-5 py-3 text-right">Due</th>
                <th className="px-5 py-3 text-right">Health</th>
                <th className="px-5 py-3 text-right">Status</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody>
              {loans.map((loan) => (
                <tr
                  key={loan.loanId}
                  className="border-t border-[var(--line)] transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_55%,transparent)]"
                >
                  <td className="px-5 py-4">
                    <HexDisplay
                      value={loan.loanId}
                      head={6}
                      tail={4}
                      className="text-[var(--text)]"
                    />
                    <div className="mt-0.5 text-[11px] text-[var(--text-faint)]">
                      Opened {dateShort(loan.openedAt)}
                    </div>
                  </td>
                  <td className="px-5 py-4 text-right">
                    <Money variant="stat" atomic={loan.outstandingDebtAtomic} />
                  </td>
                  <td className="px-5 py-4 text-right">
                    <Money atomic={loan.principalAtomic} />
                  </td>
                  <td className="px-5 py-4 text-right text-[13px] text-[var(--text-muted)]">
                    {dateShort(loan.maturityTs)}
                  </td>
                  <td
                    className={`px-5 py-4 text-right tabular-nums text-[13px] ${healthColor(loan.healthFactor)}`}
                  >
                    {loan.healthFactor}
                  </td>
                  <td className="px-5 py-4 text-right">
                    <StatePill state={loan.state} />
                  </td>
                  <td className="px-5 py-4 text-right">
                    <Button variant="ghost" size="sm" className="rounded-full" asChild>
                      <Link href={`/loans/${loan.loanId}`}>Open</Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function StatePill({ state }: { state: LoanState }) {
  const base = 'rounded-full font-normal normal-case tracking-normal';
  switch (state) {
    case 'closed_repaid':
      return (
        <Badge variant="success" className={base}>
          Repaid
        </Badge>
      );
    case 'closed_liquidated':
    case 'closed_bad_debt':
      return (
        <Badge className={`${base} border-rose-500/40 bg-rose-500/15 text-rose-100`}>
          Liquidated
        </Badge>
      );
    case 'liquidation_planned':
    case 'liquidation_pending':
      return (
        <Badge variant="warning" className={base}>
          Liquidating
        </Badge>
      );
    case 'overdue':
      return (
        <Badge variant="warning" className={base}>
          Overdue
        </Badge>
      );
    case 'pending':
      return (
        <Badge variant="warning" className={base}>
          Pending
        </Badge>
      );
    default:
      return (
        <Badge variant="default" className={`${base} border-[var(--line)] bg-[var(--surface)]`}>
          Active
        </Badge>
      );
  }
}
