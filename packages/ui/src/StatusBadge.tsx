import clsx from 'clsx';
import type { LoanState } from '@revalon/types';

export interface StatusBadgeProps {
  state: LoanState | string;
  className?: string;
}

const TONE_MAP: Record<string, string> = {
  pending: 'bg-[var(--revalon-warn)]/15 text-[var(--revalon-warn)] border-[var(--revalon-warn)]/40',
  active:
    'bg-[var(--revalon-accent)]/12 text-[var(--revalon-accent)] border-[var(--revalon-accent)]/40',
  closed_repaid:
    'bg-[var(--revalon-success)]/12 text-[var(--revalon-success)] border-[var(--revalon-success)]/40',
  liquidation_planned:
    'bg-[var(--revalon-warn)]/15 text-[var(--revalon-warn)] border-[var(--revalon-warn)]/40',
  closed_liquidated:
    'bg-[var(--revalon-danger)]/12 text-[var(--revalon-danger)] border-[var(--revalon-danger)]/40',
};

const LABEL_MAP: Record<string, string> = {
  pending: 'Pending',
  active: 'Active',
  closed_repaid: 'Repaid',
  liquidation_planned: 'Liquidating',
  closed_liquidated: 'Liquidated',
};

export function StatusBadge({ state, className }: StatusBadgeProps) {
  const tone = TONE_MAP[state] ?? TONE_MAP.pending;
  const label = LABEL_MAP[state] ?? state;
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] uppercase tracking-wide revalon-mono rounded-full border',
        tone,
        className,
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}
