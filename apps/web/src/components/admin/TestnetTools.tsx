'use client';

/**
 * TestnetTools — three-button bad-debt liquidation harness for /admin.
 *
 * Why this exists: testing the bad-debt path end-to-end on Amoy normally
 * requires `cast send setGracePeriod`, waiting hours for the keeper, then
 * manually invoking `openPlan` + `finalize`. This panel collapses that into
 * three clicks, calling /admin/testnet/* server endpoints that drive the
 * keeper hot wallet.
 *
 * Rendering gates:
 *   • Hidden entirely on Polygon mainnet (chainId 137) via `isTestnet()`.
 *   • The API also refuses these endpoints when `cfg.ChainID == 137` or when
 *     `KEEPER_PRIVATE_KEY` is unset, so even a misconfigured client cannot
 *     bypass the gate.
 *
 * Buttons:
 *   1. GracePeriodControl — POST /admin/testnet/set-grace-period { seconds }
 *      Lowers the on-chain grace window so the keeper transitions the loan
 *      Overdue → LiquidationPending within seconds rather than 48h.
 *   2. ForceOverdueButton (per matured Active loan) — POST
 *      /admin/testnet/force-overdue { loanId }. Calls markOverdue on-chain.
 *   3. ExecutePlanButton (per LiquidationPending loan) — POST
 *      /admin/testnet/execute-plan { loanId }. Calls openPlan + finalize on
 *      the executor.
 *
 * After each successful tx the relevant TanStack Query keys are invalidated;
 * the SSE hub also pushes the resulting reconciler event, so the loan card
 * on /loans/:id flips state without a refresh.
 */

import { useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, Hammer, ShieldAlert, Timer, Zap } from 'lucide-react';

import type { LoanModel } from '@/lib/models';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { txUrl } from '@/lib/explorer';
import { toUserMessage } from '@/lib/api-errors';
import {
  useTestnetExecutePlan,
  useTestnetForceOverdue,
  useTestnetSetGracePeriod,
} from '@/hooks/useAdmin';

interface TestnetToolsProps {
  loans: LoanModel[];
}

export function TestnetTools({ loans }: TestnetToolsProps) {
  const maturedActive = loans.filter((l) => l.isActive && l.isMatured);
  const pendingLiquidation = loans.filter((l) => l.isLiquidating);

  return (
    <section className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-5 space-y-5">
      <header className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-300/90" aria-hidden />
        <div>
          <h2 className="text-base font-semibold text-amber-200">
            Testnet tools — bad-debt liquidation harness
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-amber-200/70">
            Disabled on Polygon mainnet (server returns 403 with{' '}
            <code className="font-mono text-amber-200/90">testnet_only</code>). Each button submits
            an on-chain tx via the API&apos;s keeper hot wallet.
          </p>
        </div>
      </header>

      <GracePeriodControl />

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-amber-200/90">
          Step 2 — Force matured loans to <span className="font-mono">overdue</span>
        </h3>
        {maturedActive.length === 0 ? (
          <p className="text-xs text-amber-200/60">
            No matured Active loans found. Open a short-term loan via{' '}
            <code className="font-mono">/borrow</code> and wait for its maturity to pass first.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {maturedActive.map((loan) => (
              <ForceOverdueButton key={loan.id} loan={loan} />
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-amber-200/90">
          Step 3 — Drive executor (<span className="font-mono">openPlan</span> +{' '}
          <span className="font-mono">finalize</span>) on liquidation-pending loans
        </h3>
        {pendingLiquidation.length === 0 ? (
          <p className="text-xs text-amber-200/60">
            No loans in <span className="font-mono">liquidation_pending</span>. After Step 2, wait
            for the keeper to fire <span className="font-mono">triggerLiquidation</span> (or shorten{' '}
            <span className="font-mono">gracePeriod</span> in Step 1) before this button appears.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {pendingLiquidation.map((loan) => (
              <ExecutePlanButton key={loan.id} loan={loan} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// ─────────  GracePeriodControl  ─────────

function GracePeriodControl() {
  const setGrace = useTestnetSetGracePeriod();
  const [seconds, setSeconds] = useState<string>('60');

  const submit = async () => {
    const n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0 || n > 30 * 24 * 60 * 60) {
      toast.error('gracePeriod must be in (0, 30 days] seconds');
      return;
    }
    try {
      const res = await setGrace.mutateAsync(n);
      toast.success(`gracePeriod set to ${res.seconds}s`, {
        description: shortHash(res.txHash),
        action: {
          label: 'View tx',
          onClick: () => window.open(txUrl(res.txHash), '_blank', 'noopener'),
        },
      });
    } catch (e) {
      toast.error('setGracePeriod failed', { description: toUserMessage(e) });
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-amber-500/20 bg-black/20 p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200/90">
        <Timer className="h-4 w-4 shrink-0" aria-hidden /> Step 1 — Shorten on-chain grace period
      </h3>
      <p className="text-xs text-amber-200/60">
        Lowers <span className="font-mono">RelayLoanManager.gracePeriod</span> so the keeper
        transitions Overdue → LiquidationPending within seconds instead of the 48h default.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grow min-w-[180px]">
          <Label htmlFor="grace-seconds" className="text-xs text-amber-200/80">
            New gracePeriod (seconds)
          </Label>
          <Input
            id="grace-seconds"
            type="number"
            inputMode="numeric"
            min={1}
            max={30 * 24 * 60 * 60}
            value={seconds}
            onChange={(e) => setSeconds(e.target.value)}
            className="mt-1 font-mono"
          />
        </div>
        <Button
          type="button"
          onClick={submit}
          disabled={setGrace.isPending}
          className="h-9 shrink-0"
        >
          {setGrace.isPending ? 'Submitting…' : 'setGracePeriod'}
        </Button>
      </div>
    </div>
  );
}

// ─────────  ForceOverdueButton  ─────────

function ForceOverdueButton({ loan }: { loan: LoanModel }) {
  const forceOverdue = useTestnetForceOverdue();

  const submit = async () => {
    try {
      const res = await forceOverdue.mutateAsync(loan.id);
      toast.success(`markOverdue submitted for ${shortHash(loan.id)}`, {
        description: shortHash(res.txHash),
        action: {
          label: 'View tx',
          onClick: () => window.open(txUrl(res.txHash), '_blank', 'noopener'),
        },
      });
    } catch (e) {
      toast.error('markOverdue failed', { description: toUserMessage(e) });
    }
  };

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/20 bg-black/20 px-3 py-2">
      <div className="min-w-0 text-xs text-amber-200/80">
        <code className="font-mono text-amber-100/90" title={loan.id}>
          {shortHash(loan.id)}
        </code>
        <span className="ml-2 text-amber-200/60">matured {loan.maturityDate.toLocaleString()}</span>
      </div>
      <Button
        type="button"
        size="sm"
        onClick={submit}
        disabled={forceOverdue.isPending}
        className="h-8 shrink-0"
      >
        <Hammer className="mr-1.5 h-3.5 w-3.5" aria-hidden />
        {forceOverdue.isPending ? 'Submitting…' : 'markOverdue'}
      </Button>
    </li>
  );
}

// ─────────  ExecutePlanButton  ─────────

function ExecutePlanButton({ loan }: { loan: LoanModel }) {
  const executePlan = useTestnetExecutePlan();

  const submit = async () => {
    try {
      const res = await executePlan.mutateAsync({ loanId: loan.id });
      toast.success(`openPlan + finalize submitted for ${shortHash(loan.id)}`, {
        description: (
          <span className="space-x-2">
            <a
              href={txUrl(res.openPlanTxHash)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline"
            >
              openPlan <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
            <a
              href={txUrl(res.finalizeTxHash)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline"
            >
              finalize <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          </span>
        ),
      });
    } catch (e) {
      toast.error('execute-plan failed', { description: toUserMessage(e) });
    }
  };

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/20 bg-black/20 px-3 py-2">
      <div className="min-w-0 text-xs text-amber-200/80">
        <code className="font-mono text-amber-100/90" title={loan.id}>
          {shortHash(loan.id)}
        </code>
        <span className="ml-2 text-amber-200/60">
          outstanding {loan.outstandingDebt.format({ decimals: 2 })} USDC
        </span>
      </div>
      <Button
        type="button"
        size="sm"
        onClick={submit}
        disabled={executePlan.isPending}
        className="h-8 shrink-0"
      >
        <Zap className="mr-1.5 h-3.5 w-3.5" aria-hidden />
        {executePlan.isPending ? 'Submitting…' : 'execute-plan'}
      </Button>
    </li>
  );
}

function shortHash(s: string): string {
  if (!s) return '';
  if (s.length <= 14) return s;
  return `${s.slice(0, 8)}…${s.slice(-6)}`;
}
