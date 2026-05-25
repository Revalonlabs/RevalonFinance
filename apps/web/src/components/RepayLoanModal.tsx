'use client';

import { useEffect, useState } from 'react';
import { useRepayLoan, useRepayPreview } from '@/hooks/useLoans';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Money } from '@/components/Money';
import { TxLink } from '@/components/TxLink';
import { surfacePremium } from '@/lib/chrome';
import type { RepayPreview } from '@revalon/types';
import { Loader2, ShieldCheck, AlertTriangle } from 'lucide-react';

interface Props {
  loanId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RepayLoanModal({ loanId, open, onOpenChange }: Props) {
  const preview = useRepayPreview(open ? loanId : undefined);
  const repay = useRepayLoan(loanId);

  // Close the modal automatically a few seconds after success.
  useEffect(() => {
    if (repay.step === 'done' && repay.txHash) {
      const t = setTimeout(() => onOpenChange(false), 3500);
      return () => clearTimeout(t);
    }
  }, [repay.step, repay.txHash, onOpenChange]);

  const data = preview.data;
  const blocked = !data?.repayable;
  const insufficient = !!data && !data.hasSufficientBalance;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`max-w-md ${surfacePremium}`}>
        <DialogHeader>
          <DialogTitle className="text-lg font-semibold tracking-tight">Repay loan</DialogTitle>
          <DialogDescription className="text-sm text-[var(--text-muted)]">
            Close this loan by sending USDC back to the LoanManager. Your collateral is released to
            your wallet in the same transaction.
          </DialogDescription>
        </DialogHeader>

        {!data ? (
          <div className="flex items-center gap-3 py-6 text-sm text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading repay preview…
          </div>
        ) : (
          <div className="space-y-4">
            {data.inGracePeriod ? (
              <GraceBanner preview={data} />
            ) : data.loanState === 'liquidation_pending' ||
              data.loanState === 'liquidation_planned' ? (
              <PostGraceBanner reason={data.blockedReason} />
            ) : null}

            <div className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] p-4 space-y-2 text-sm">
              <Row label="Outstanding debt">
                <Money atomic={data.outstandingDebtAtomic} />
              </Row>
              <Row label="Ops fee">
                <Money atomic={data.opsFeeAtomic} />
              </Row>
              <Row label="Total to repay" emphasised>
                <Money atomic={data.totalRepayAtomic} />
              </Row>
              <div className="mt-3 border-t border-[var(--line)] pt-3 space-y-2">
                <Row label="Your USDC balance">
                  <Money atomic={data.borrowerBalanceAtomic} />
                </Row>
                <Row label="Approved allowance">
                  <Money atomic={data.borrowerAllowanceAtomic} />
                </Row>
              </div>
            </div>

            {insufficient ? (
              <p className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                You need additional USDC in your wallet to repay this loan.
              </p>
            ) : null}

            {blocked ? (
              <p className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-100">
                {data.blockedReason ?? 'Loan is not in a repayable state.'}
              </p>
            ) : null}

            {repay.step !== 'idle' && repay.step !== 'done' ? (
              <StepIndicator step={repay.step} needsApproval={data.needsApproval} />
            ) : null}

            {repay.step === 'done' && repay.txHash ? (
              <p className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-100">
                <ShieldCheck className="h-4 w-4" />
                Repayment submitted — closing once confirmed.
                <TxLink hash={repay.txHash} className="text-[11px] underline" />
              </p>
            ) : null}
          </div>
        )}

        <DialogFooter className="gap-2">
          <DialogClose asChild>
            <Button variant="ghost" className="h-10 rounded-full">
              Cancel
            </Button>
          </DialogClose>
          <Button
            className="h-10 rounded-full"
            disabled={!data || blocked || insufficient || repay.isPending}
            onClick={() => repay.repay()}
          >
            {repay.isPending ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                {repay.step === 'approve' ? 'Approving…' : 'Repaying…'}
              </span>
            ) : data?.needsApproval ? (
              'Approve & repay'
            ) : (
              'Repay'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({
  label,
  children,
  emphasised,
}: {
  label: string;
  children: React.ReactNode;
  emphasised?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[var(--text-muted)]">{label}</span>
      <span
        className={
          emphasised
            ? 'font-semibold text-[var(--text)]'
            : 'font-mono text-[var(--text)]'
        }
      >
        {children}
      </span>
    </div>
  );
}

function GraceBanner({ preview }: { preview: RepayPreview }) {
  const secs = preview.secondsToGraceEnd ?? 0;
  const formatted = formatCountdown(secs);
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
      <p className="font-medium">In grace period</p>
      <p className="mt-1 leading-relaxed">
        You have <span className="font-mono">{formatted}</span> left to repay without triggering
        liquidation. After that, the keeper will hand the loan to the executor.
      </p>
    </div>
  );
}

function PostGraceBanner({ reason }: { reason?: string }) {
  return (
    <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-100">
      <p className="font-medium">Grace period expired</p>
      <p className="mt-1 leading-relaxed">
        {reason ?? 'Liquidation is already pending — direct repay is no longer accepted on-chain.'}
      </p>
    </div>
  );
}

function StepIndicator({
  step,
  needsApproval,
}: {
  step: 'approve' | 'repay' | 'recording';
  needsApproval: boolean;
}) {
  const items: { id: string; label: string }[] = [];
  if (needsApproval) items.push({ id: 'approve', label: 'Approve USDC' });
  items.push({ id: 'repay', label: 'Repay loan' });
  items.push({ id: 'recording', label: 'Record submission' });
  const currentIdx = items.findIndex((i) => i.id === step);
  return (
    <ol className="space-y-1 text-xs text-[var(--text-muted)]">
      {items.map((it, idx) => (
        <li key={it.id} className="flex items-center gap-2">
          <span
            className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${
              idx < currentIdx
                ? 'bg-emerald-500/80 text-black'
                : idx === currentIdx
                  ? 'bg-[var(--pink-500)] text-black'
                  : 'bg-[color-mix(in_srgb,var(--text)_15%,transparent)] text-[var(--text-muted)]'
            }`}
          >
            {idx + 1}
          </span>
          <span className={idx === currentIdx ? 'text-[var(--text)]' : ''}>{it.label}</span>
        </li>
      ))}
    </ol>
  );
}

function formatCountdown(secs: number) {
  if (secs <= 0) return '0s';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}
