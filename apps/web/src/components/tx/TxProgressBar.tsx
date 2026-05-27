'use client';

import { motion } from 'framer-motion';

import type { TxStatus } from '@/lib/tx/store';

/** Shared tx progress bar — used by TxDrawer and any inline tx status UI. */
export function TxProgressBar({ status }: { status: TxStatus }) {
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
