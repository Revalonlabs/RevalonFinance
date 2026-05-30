'use client';

import { useEffect } from 'react';
import { useConnectWallet } from '@privy-io/react-auth';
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
import { formatTransactionError } from '@/lib/tx-errors';
import { toUserMessage } from '@/lib/api-errors';
import type { RepayPreview } from '@revalon/types';
import { Loader2, ShieldCheck, AlertTriangle, Wallet } from 'lucide-react';
import { toast } from 'sonner';

interface Props {
  loanId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RepayLoanModal({ loanId, open, onOpenChange }: Props) {
  const preview = useRepayPreview(open ? loanId : undefined);
  // Pass borrowerAddress so the hook can pre-resolve the required Privy
  // wallet and the modal can render the wrong-wallet banner before the
  // user clicks Repay (avoids burning a transaction that would revert
  // with `LM: !borrower`).
  const repay = useRepayLoan(loanId, preview.data?.borrowerAddress);

  // Close the modal automatically a few seconds after success.
  useEffect(() => {
    if (repay.step === 'done' && repay.txHash) {
      const t = setTimeout(() => onOpenChange(false), 3500);
      return () => clearTimeout(t);
    }
  }, [repay.step, repay.txHash, onOpenChange]);

  const data = preview.data;
  const blocked = !data?.repayable;
  const repayInFlight = repay.isPending || repay.step !== 'idle';
  const insufficient = !!data && !data.hasSufficientBalance;
  const wrongWallet = !!data?.borrowerAddress && !repay.signer.matches;
  // Privy's connect-wallet modal — used by the banner when the loan's
  // borrower wallet isn't in the current session's connected wallets list
  // (e.g. MetaMask was linked at open time but the user has since signed
  // back in via email and the extension never reconnected).
  const { connectWallet } = useConnectWallet();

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
              <Callout tone="warning">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                You need additional USDC in your wallet to repay this loan.
              </Callout>
            ) : null}

            {wrongWallet && !blocked ? (
              <WrongWalletBanner
                required={data.borrowerAddress}
                active={repay.signer.active?.address}
                canSwitch={repay.signer.available.some(
                  (w) => w.address.toLowerCase() === data.borrowerAddress.toLowerCase(),
                )}
                onSwitch={async () => {
                  try {
                    await repay.signer.ensure();
                  } catch (e) {
                    toast.error('Could not switch wallet', {
                      description: formatTransactionError(e),
                    });
                  }
                }}
                onConnect={() => connectWallet()}
              />
            ) : null}

            {blocked && !repayInFlight ? (
              <Callout tone="error">
                {data.blockedReason?.trim() || 'Loan is not in a repayable state.'}
              </Callout>
            ) : null}

            {repay.error && repay.step === 'idle' ? (
              <Callout tone="error">{toUserMessage(repay.error)}</Callout>
            ) : null}

            {repay.step !== 'idle' && repay.step !== 'done' ? (
              <StepIndicator step={repay.step} needsApproval={data.needsApproval} />
            ) : null}

            {repay.step === 'done' && repay.txHash ? (
              <div className="rounded-xl border border-[color-mix(in_srgb,var(--green)_35%,var(--line))] bg-[color-mix(in_srgb,var(--green)_8%,var(--surface))] p-3 text-sm text-[var(--text)]">
                <div className="flex items-start gap-2">
                  <ShieldCheck
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--green)]"
                    aria-hidden
                  />
                  <div className="min-w-0 space-y-2">
                    <p className="leading-relaxed">Repayment submitted — closing once confirmed.</p>
                    <TxLink hash={repay.txHash} variant="pill" label="View transaction" />
                  </div>
                </div>
              </div>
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
            disabled={!data || blocked || insufficient || wrongWallet || repay.isPending}
            onClick={() => repay.repay()}
          >
            {repay.isPending ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                {repay.step === 'approve' ? 'Approving…' : 'Repaying…'}
              </span>
            ) : wrongWallet ? (
              'Switch wallet to continue'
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
        className={emphasised ? 'font-semibold text-[var(--text)]' : 'font-mono text-[var(--text)]'}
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
    <Callout tone="warning">
      <p className="font-medium">In grace period</p>
      <p className="mt-1 leading-relaxed">
        You have <span className="font-mono">{formatted}</span> left to repay without triggering
        liquidation. After that, the keeper will hand the loan to the executor.
      </p>
    </Callout>
  );
}

function PostGraceBanner({ reason }: { reason?: string }) {
  return (
    <Callout tone="error">
      <p className="font-medium">Grace period expired</p>
      <p className="mt-1 leading-relaxed">
        {reason?.trim() ||
          'Liquidation is already pending — direct repay is no longer accepted on-chain.'}
      </p>
    </Callout>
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
                  ? 'bg-[var(--brand)] text-[var(--bg)]'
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

function WrongWalletBanner({
  required,
  active,
  canSwitch,
  onSwitch,
  onConnect,
}: {
  required: string;
  active?: string;
  canSwitch: boolean;
  onSwitch: () => void;
  onConnect: () => void;
}) {
  return (
    <Callout tone="warning">
      <p className="flex items-center gap-2 font-medium">
        <Wallet className="h-3.5 w-3.5" />
        Wrong wallet active
      </p>
      <p className="mt-1 leading-relaxed">
        This loan was opened by <span className="font-mono">{shortAddr(required)}</span>
        {active ? (
          <>
            {' '}
            — but your active wallet is <span className="font-mono">{shortAddr(active)}</span>.
          </>
        ) : (
          <>. No EVM wallet is currently active.</>
        )}{' '}
        {canSwitch
          ? 'Switch to the borrower wallet to repay.'
          : `Connect ${shortAddr(required)} to your Privy session and retry.`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {canSwitch ? (
          <button
            type="button"
            onClick={onSwitch}
            className="inline-flex items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold)_12%,var(--surface))] px-3 py-1 text-[11px] font-medium text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--gold)_18%,var(--surface))]"
          >
            Switch to {shortAddr(required)}
          </button>
        ) : (
          <button
            type="button"
            onClick={onConnect}
            className="inline-flex items-center gap-1 rounded-full border border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold)_12%,var(--surface))] px-3 py-1 text-[11px] font-medium text-[var(--text)] hover:bg-[color-mix(in_srgb,var(--gold)_18%,var(--surface))]"
          >
            Connect {shortAddr(required)}
          </button>
        )}
      </div>
    </Callout>
  );
}

function shortAddr(addr: string): string {
  if (!addr) return '';
  if (addr.length < 10) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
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

const CALLOUT_STYLES = {
  warning:
    'border-[color-mix(in_srgb,var(--gold)_40%,var(--line))] bg-[color-mix(in_srgb,var(--gold)_10%,var(--surface))] text-[var(--text)]',
  error:
    'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-100',
} as const;

function Callout({
  tone,
  children,
}: {
  tone: keyof typeof CALLOUT_STYLES;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`flex items-start gap-2 rounded-xl border p-3 text-xs leading-relaxed ${CALLOUT_STYLES[tone]}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      {children}
    </div>
  );
}
