'use client';
import { formatUSDC, type AtomicAmount } from '@revalon/types';
import clsx from 'clsx';

export function Money({
  atomic,
  symbol = 'USDC',
  className,
  decimals = 2,
}: {
  atomic: AtomicAmount | string | undefined;
  symbol?: string;
  className?: string;
  decimals?: number;
}) {
  if (!atomic) return <span className={clsx('mono', className)}>—</span>;
  const human = formatUSDC(atomic, { decimals });
  return (
    <span className={clsx('mono', className)}>
      {human}
      {symbol && <span className="text-revalon-300/60 ml-1">{symbol}</span>}
    </span>
  );
}

export function Bps({ value, className }: { value: number | undefined; className?: string }) {
  if (value === undefined || value === null) return <span className={className}>—</span>;
  return <span className={clsx('mono', className)}>{(value / 100).toFixed(2)}%</span>;
}
