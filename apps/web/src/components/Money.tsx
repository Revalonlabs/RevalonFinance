'use client';
import { formatUSDC, type AtomicAmount } from '@revalon/types';
import clsx from 'clsx';

export function Money({
  atomic,
  symbol = 'USDC',
  className,
  symbolClassName,
  decimals = 2,
  variant = 'default',
  accent,
}: {
  atomic: AtomicAmount | string | undefined;
  symbol?: string;
  className?: string;
  /** Override currency / unit label color */
  symbolClassName?: string;
  decimals?: number;
  /** `display` — large dashboard figures, tabular sans + accent unit */
  variant?: 'default' | 'display';
  /** Positive / highlight amount (e.g. current value) — number only; unit keeps currency accent */
  accent?: boolean;
}) {
  if (!atomic) return <span className={clsx('mono text-[var(--text-muted)]', className)}>—</span>;
  const human = formatUSDC(atomic, { decimals });

  const numberClass =
    variant === 'display'
      ? clsx(
          'font-semibold tabular-nums tracking-tight text-[clamp(1.25rem,2.5vw,1.75rem)]',
          accent ? 'text-[var(--green)]' : 'text-[var(--text)]',
        )
      : clsx('mono', accent && 'text-[var(--green)]');

  const unitClass = clsx(
    variant === 'display'
      ? 'ml-2 text-[0.68rem] font-semibold uppercase tracking-[0.1em] text-[var(--currency-label)]'
      : 'ml-1 text-[var(--currency-label)]',
    symbolClassName,
  );

  return (
    <span className={clsx(numberClass, className)}>
      {human}
      {symbol ? <span className={unitClass}>{symbol}</span> : null}
    </span>
  );
}

export function Bps({ value, className }: { value: number | undefined; className?: string }) {
  if (value === undefined || value === null) return <span className={className}>—</span>;
  return <span className={clsx('mono', className)}>{(value / 100).toFixed(2)}%</span>;
}
