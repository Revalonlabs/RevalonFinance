'use client';

import { Copy, Share2, Trophy } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const REFERRALS = [
  ['0x9f2a…', 'May 7', '$500', '+525 pts'],
  ['0x3b1c…', 'May 2', '$200', '+510 pts'],
  ['0x7e44…', 'Apr 28', '$1,200', '+560 pts'],
];

const LEADERBOARD = [
  ['#1', '0x1a2b…', '28,400', '◆ Plat'],
  ['#2', '0x3c4d…', '19,200', '◆ Plat'],
  ['#3', '0x5e6f…', '14,750', '◆ Plat'],
  ['#47', 'You · 0x69b5…', '4,820', '✦ Gold'],
];

export default function ReferralPage() {
  return (
    <div className="space-y-4">
      <div>
        <p className="eyebrow">Referral program</p>
        <h1 className="text-4xl">Referrals</h1>
      </div>

      <div className="grid lg:grid-cols-2 gap-3">
        <div className="space-y-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl">Your referral link</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3 flex items-center justify-between">
                <span className="mono text-lg">REVALON-0X69B5</span>
                <Button variant="secondary" size="sm">
                  <Copy className="h-4 w-4 mr-1" />
                  Copy
                </Button>
              </div>
              <p className="text-sm text-[var(--text-muted)]">
                500 pts when referee funds first $100. Gold tier earns extra 5% of referee points
                for the epoch.
              </p>
              <div className="flex gap-2">
                <Button>
                  <Share2 className="h-4 w-4 mr-1" />
                  Share on X
                </Button>
                <Button variant="ghost">Copy message</Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-xl">Your referrals</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <table className="w-full text-sm">
                <thead className="eyebrow text-left">
                  <tr>
                    <th className="pb-2">Wallet</th>
                    <th>Joined</th>
                    <th>Deposited</th>
                    <th>Pts earned you</th>
                  </tr>
                </thead>
                <tbody>
                  {REFERRALS.map((r) => (
                    <tr key={r[0]} className="border-t border-[var(--line)]">
                      <td className="py-2 mono">{r[0]}</td>
                      <td className="mono text-[var(--text-muted)]">{r[1]}</td>
                      <td className="mono text-[var(--green)]">{r[2]}</td>
                      <td className="mono text-[var(--green)]">{r[3]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-xl inline-flex items-center gap-2">
                <Trophy className="h-4 w-4" />
                Epoch leaderboard
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <table className="w-full text-sm">
                <thead className="eyebrow text-left">
                  <tr>
                    <th className="pb-2">#</th>
                    <th>Wallet</th>
                    <th>Points</th>
                    <th>Tier</th>
                  </tr>
                </thead>
                <tbody>
                  {LEADERBOARD.map((r) => (
                    <tr key={r[0]} className="border-t border-[var(--line)]">
                      <td className="py-2 mono">{r[0]}</td>
                      <td className="mono">{r[1]}</td>
                      <td className="mono text-[var(--green)]">{r[2]}</td>
                      <td>
                        <Badge variant={r[3].includes('Gold') ? 'warning' : 'default'}>
                          {r[3]}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-xl">Epoch prizes</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-[var(--text-muted)] space-y-2">
              <p className="flex justify-between">
                <span>🥇 #1 — Top lender</span>
                <span className="mono">$500 USDC + ◆ Plat lifetime</span>
              </p>
              <p className="flex justify-between">
                <span>Top 10 lenders</span>
                <span className="mono">50% fee waiver next epoch</span>
              </p>
              <p className="flex justify-between">
                <span>Top referrer</span>
                <span className="mono">$200 USDC + early access badge</span>
              </p>
              <p className="flex justify-between">
                <span>All Platinum</span>
                <span className="mono">Governance allocation S1</span>
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
