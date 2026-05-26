'use client';

/**
 * TxDrawer — global pending-tx surface (bottom-right floating drawer).
 *
 * Subscribes directly to the TxStore so every active transaction across the
 * app is visible here. Survives page navigation and full refresh because the
 * store is persisted to IndexedDB.
 *
 * Spec reference: §5.2 TxDrawer.
 */

import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, ExternalLink, Loader2, X, XCircle } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';

import { selectPendingTxs, useTxStore, type Tx, type TxStatus } from '@/lib/tx/store';
import { txItemVariants, transitions } from '@/lib/motion';
import { txUrl, shortHash } from '@/lib/explorer';

const ACTION_LABELS: Record<Tx['action']['kind'], string> = {
  approve_erc20: 'Approving',
  approve_erc1155: 'Approving collateral',
  open_loan: 'Opening loan',
  repay_loan: 'Repaying loan',
  deposit_pool: 'Depositing',
  withdraw_pool: 'Withdrawing',
  claim_faucet: 'Claiming testnet tokens',
};

export function TxDrawer() {
  // useShallow is REQUIRED for Zustand v5 selectors that derive a new array /
  // object on every call. Without it, every render produces a fresh reference,
  // useSyncExternalStore re-renders forever, and React throws "Maximum update
  // depth exceeded". See: https://zustand.docs.pmnd.rs/migrations/migrating-to-v5
  const pending = useTxStore(useShallow(selectPendingTxs));
  const dismiss = useTxStore((s) => s.dismiss);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-4 z-40 mx-auto flex w-full max-w-sm flex-col gap-2 px-4 sm:right-4 sm:left-auto sm:px-0"
      aria-live="polite"
      aria-relevant="additions text"
    >
      <AnimatePresence initial={false}>
        {pending.map((tx) => (
          <motion.div
            key={tx.id}
            layout
            variants={txItemVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={transitions.modal}
            className="pointer-events-auto overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[var(--bg-elevated)] p-4 shadow-2xl"
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <StatusIcon status={tx.status} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[var(--text)]">
                    {tx.stepLabel ?? ACTION_LABELS[tx.action.kind] ?? tx.action.kind}
                  </p>
                  <p className="truncate text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                    {statusLabel(tx.status)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => dismiss(tx.id)}
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--surface)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <ProgressBar status={tx.status} />
            {tx.hashes.length > 0 && (
              <div className="mt-2 space-y-1">
                {tx.hashes.map((h, i) => (
                  <a
                    key={h}
                    href={txUrl(h)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-1 text-[11px] mono text-[var(--text-muted)] hover:text-[var(--text)]"
                  >
                    <span className="opacity-60">{i + 1}.</span>
                    {shortHash(h, 8, 6)}
                    <ExternalLink className="h-2.5 w-2.5" aria-hidden />
                  </a>
                ))}
              </div>
            )}
            {tx.error && (
              <p className="mt-2 text-[11px] text-red-600 dark:text-red-400">
                {tx.error.userRejected ? 'Cancelled in wallet' : tx.error.message}
              </p>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function StatusIcon({ status }: { status: TxStatus }) {
  if (status === 'awaiting_signature' || status === 'submitted')
    return (
      <Loader2 className="h-4 w-4 animate-spin text-[var(--brand-accent,#9021f5)]" aria-hidden />
    );
  if (status === 'mined' || status === 'confirmed')
    return <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden />;
  if (status === 'failed' || status === 'reorged')
    return <XCircle className="h-4 w-4 text-red-500" aria-hidden />;
  return null;
}

function statusLabel(s: TxStatus): string {
  switch (s) {
    case 'awaiting_signature':
      return 'Confirm in wallet';
    case 'submitted':
      return 'Submitted';
    case 'mined':
      return 'Mined';
    case 'confirmed':
      return 'Confirmed';
    case 'failed':
      return 'Failed';
    case 'reorged':
      return 'Reorged';
  }
}

function ProgressBar({ status }: { status: TxStatus }) {
  const pct =
    status === 'awaiting_signature'
      ? 25
      : status === 'submitted'
        ? 60
        : status === 'mined'
          ? 90
          : status === 'confirmed'
            ? 100
            : status === 'failed' || status === 'reorged'
              ? 100
              : 0;
  const color =
    status === 'failed' || status === 'reorged' ? '#dc2626' : 'var(--brand-accent,#9021f5)';
  return (
    <div className="h-1 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_8%,transparent)]">
      <motion.div
        className="h-full rounded-full"
        initial={false}
        animate={{ width: `${pct}%`, background: color }}
        transition={{ type: 'spring', stiffness: 220, damping: 28 }}
        style={{ background: color }}
      />
    </div>
  );
}
