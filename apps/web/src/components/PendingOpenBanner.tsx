'use client';

import type { PendingLoanOpen } from '@revalon/types';
import { Money } from '@/components/Money';
import { pendingOpenStatus } from '@/lib/loan-pending';
import { txUrl } from '@/lib/explorer';

export function PendingOpenBanner({ items }: { items: PendingLoanOpen[] }) {
  if (items.length === 0) return null;

  return (
    <div className="mb-4 space-y-3">
      {items.map((p) => {
        const stale = pendingOpenStatus(p.submittedAtUnix) === 'stale';
        return (
          <div
            key={p.txHash}
            className={
              stale
                ? 'rounded-xl border border-[color-mix(in_srgb,var(--gold)_45%,var(--line))] bg-[color-mix(in_srgb,var(--gold-bg)_12%,var(--surface))] px-4 py-3 text-sm'
                : 'rounded-xl border border-[color-mix(in_srgb,var(--blue)_35%,var(--line))] bg-[color-mix(in_srgb,var(--blue)_6%,var(--surface))] px-4 py-3 text-sm'
            }
          >
            <p className="font-medium text-[var(--text)]">
              {stale ? 'Transaction may have failed' : 'On-chain loan confirming'}
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-muted)]">
              {stale ? (
                <>
                  We have not indexed a loan for this transaction after 10 minutes. Check
                  Polygonscan — if it reverted or is still pending, you may need to resubmit with
                  higher gas.
                </>
              ) : (
                <>
                  Your openLoan transaction was submitted; we&apos;re indexing it into your loan
                  book (usually within a few blocks).
                </>
              )}
            </p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] text-[var(--text-muted)]">
              <span>
                <Money atomic={p.principalAtomic} decimals={2} /> · matures{' '}
                {new Date(p.maturityTs * 1000).toLocaleDateString()}
              </span>
              <a
                href={txUrl(p.txHash)}
                target="_blank"
                rel="noreferrer"
                className="text-[var(--blue)] underline-offset-2 hover:underline"
              >
                View on Polygonscan
              </a>
            </div>
          </div>
        );
      })}
    </div>
  );
}
