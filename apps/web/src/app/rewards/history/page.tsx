'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { History } from 'lucide-react';

const EARN_RULES = [
  ['Deposit 1 USDC · hold 1 day', '1 pt / USDC / day', 'Gold: 1.5×'],
  ['Open a borrow loan', '50 pts flat', '—'],
  ['Repay before maturity', '+25 pts bonus', 'On-time bonus'],
  ['Referral signup (> $100 funded)', '500 pts', 'Per referee'],
  ['Referral ongoing yield share', '5% of referee points', 'Gold+ only'],
  ['First loan this epoch', '100 pts', 'One-time'],
  ['Deposit streak: 30 days', '250 pts', 'Streak bonus'],
];

const ACTIVITY = [
  ['Daily deposit accrual', '+75 pts', 'Today'],
  ['Referral: 0x9f2a… funded', '+500 pts', 'May 7'],
  ['Loan repaid early', '+75 pts', 'May 6'],
  ['30-day streak bonus', '+250 pts', 'May 5'],
  ['New loan opened', '+50 pts', 'May 4'],
];

export default function RewardsHistoryPage() {
  return (
    <div className="space-y-4">
      <div>
        <p className="eyebrow">Points ledger</p>
        <h1 className="flex items-center gap-2 text-4xl">
          <History className="h-9 w-9 shrink-0 text-[var(--text-muted)]" aria-hidden />
          Rewards history
        </h1>
      </div>
      <div className="grid lg:grid-cols-2 gap-3">
        <TableCard
          title="How you earn points"
          header={['Action', 'Points', 'Multiplier']}
          rows={EARN_RULES}
        />
        <TableCard title="Recent activity" header={['Event', 'Points', 'When']} rows={ACTIVITY} />
      </div>
    </div>
  );
}

function TableCard({ title, header, rows }: { title: string; header: string[]; rows: string[][] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{title}</CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        <table className="w-full text-sm">
          <thead className="eyebrow text-left">
            <tr>
              {header.map((h) => (
                <th className="pb-2" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r[0]} className="border-t border-[var(--line)]">
                <td className="py-2">{r[0]}</td>
                <td className="py-2 mono text-[var(--green)]">{r[1]}</td>
                <td className="py-2 mono text-[var(--text-muted)]">{r[2]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}
