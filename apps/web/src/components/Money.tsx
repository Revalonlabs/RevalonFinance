'use client';

import { formatUSDC, type AtomicAmount } from '@revalon/types';
import clsx from 'clsx';

import { AnimatedNumber } from '@/components/financial/AnimatedNumber';
import { Money as MoneyModel } from '@/lib/models/money';

export function Money({
  atomic,
  symbol = 'USDC',
  className,
  symbolClassName,
  decimals = 2,
  variant = 'default',
  accent,
  animate = true,
}: {
  atomic: AtomicAmount | string | undefined;
  symbol?: string;
  className?: string;
  symbolClassName?: string;
  decimals?: number;
  variant?: 'default' | 'display';
  accent?: boolean;
  /** Count-up animation for display figures (respects prefers-reduced-motion). */
  animate?: boolean;
}) {
  if (!atomic) return <span className={clsx('mono text-[var(--text-muted)]', className)}>—</span>;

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

  if (variant === 'display' && animate) {
    const money = MoneyModel.fromAtomic(atomic);
    return (
      <span className={className}>
        <AnimatedNumber
          value={money}
          decimals={decimals}
          className={numberClass}
          aria-label={`${money.format({ decimals })} ${symbol}`.trim()}
        />
        {symbol ? <span className={unitClass}>{symbol}</span> : null}
      </span>
    );
  }

  const human = formatUSDC(atomic, { decimals });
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
