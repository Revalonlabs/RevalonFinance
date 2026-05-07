'use client';

import Link from 'next/link';
import { useLoans } from '@/hooks/useLoans';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { healthColor } from '@/lib/health-color';
import type { LoanState } from '@revalon/types';

export default function LoansPage() {
  const wallet = useWalletAddress();
  const loans = useLoans(wallet);

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight text-white">Your loans</h1>
        <p className="text-revalon-300/80 mt-1">
          Active and historical loans for{' '}
          <span className="mono">{wallet || '— sign in —'}</span>.
        </p>
      </header>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-revalon-300/70 text-xs uppercase tracking-wider">
            <tr>
              <th className="text-left p-4">Loan</th>
              <th className="text-right p-4">Principal</th>
              <th className="text-right p-4">Outstanding</th>
              <th className="text-right p-4">Fee</th>
              <th className="text-right p-4">Maturity</th>
              <th className="text-right p-4">Health</th>
              <th className="text-right p-4">Status</th>
              <th className="text-right p-4"></th>
            </tr>
          </thead>
          <tbody>
            {loans.data?.loans?.map((loan) => (
              <tr key={loan.loanId} className="border-t border-revalon-line/40">
                <td className="p-4">
                  <div className="font-medium text-white mono">{loan.loanId.slice(0, 12)}…</div>
                  <div className="text-xs text-revalon-300/60">
                    Opened {new Date(loan.openedAt * 1000).toLocaleDateString()}
                  </div>
                </td>
                <td className="p-4 text-right"><Money atomic={loan.principalAtomic} /></td>
                <td className="p-4 text-right"><Money atomic={loan.outstandingDebtAtomic} /></td>
                <td className="p-4 text-right"><Money atomic={loan.feeAtomic} /></td>
                <td className="p-4 text-right mono">
                  {new Date(loan.maturityTs * 1000).toLocaleDateString()}
                </td>
                <td className={`p-4 text-right mono ${healthColor(loan.healthFactor)}`}>
                  {loan.healthFactor}
                </td>
                <td className="p-4 text-right"><StatePill state={loan.state} /></td>
                <td className="p-4 text-right">
                  <Link className="btn-ghost text-sm" href={`/loans/${loan.loanId}`}>
                    Open
                  </Link>
                </td>
              </tr>
            ))}
            {loans.data && loans.data.loans?.length === 0 && (
              <tr>
                <td colSpan={8} className="p-10 text-center">
                  <div className="text-revalon-300/80">
                    No active loans yet — your borrow journey starts here.
                  </div>
                  <div className="mt-3 inline-flex items-center gap-3">
                    <Link href="/borrow" className="btn-primary">
                      Open your first loan →
                    </Link>
                    <Link href="/faucet" className="btn-ghost text-sm">
                      Need test positions? Use the faucet
                    </Link>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function StatePill({ state }: { state: LoanState }) {
  switch (state) {
    case 'closed_repaid':
      return <span className="pill pill-repaid">Repaid</span>;
    case 'closed_liquidated':
      return <span className="pill pill-danger">Liquidated</span>;
    case 'liquidation_planned':
      return <span className="pill pill-warn">Liquidating</span>;
    case 'pending':
      return <span className="pill pill-warn">Pending</span>;
    default:
      return <span className="pill pill-active">Active</span>;
  }
}
