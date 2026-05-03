import { formatUSDC, type AtomicAmount } from '@revalon/types';
import clsx from 'clsx';

export interface MoneyDisplayProps {
  atomic: AtomicAmount | bigint | null | undefined;
  decimals?: number;
  compact?: boolean;
  unit?: string;
  /** Show sign for non-negative values (e.g. yield "+0.50"). */
  showPositiveSign?: boolean;
  className?: string;
  ariaLabel?: string;
  hidden?: boolean;
  /** Mute when zero. */
  muteZero?: boolean;
}

/**
 * Renders an AtomicAmount as a tabular monospace number.
 * NEVER coerces to JS number — uses BigInt division throughout.
 */
export function MoneyDisplay({
  atomic,
  decimals = 2,
  compact = false,
  unit = 'USDC',
  showPositiveSign = false,
  className,
  ariaLabel,
  hidden = false,
  muteZero = false,
}: MoneyDisplayProps) {
  if (atomic === null || atomic === undefined || hidden) {
    return (
      <span className={clsx('revalon-mono text-[var(--revalon-text-subtle)]', className)}>—</span>
    );
  }
  const formatted = formatUSDC(atomic, { decimals, compact });
  const isZero = formatted.replace(/[^0-9]/g, '').replace(/^0+$/, '') === '';
  const isNegative = formatted.startsWith('-');
  const sign = isNegative
    ? ''
    : showPositiveSign && !isZero
      ? '+'
      : '';

  return (
    <span
      className={clsx(
        'revalon-mono whitespace-nowrap',
        muteZero && isZero && 'text-[var(--revalon-text-subtle)]',
        className,
      )}
      aria-label={ariaLabel ?? `${formatted} ${unit}`}
    >
      {sign}
      {formatted}
      {unit ? ` ${unit}` : null}
    </span>
  );
}
