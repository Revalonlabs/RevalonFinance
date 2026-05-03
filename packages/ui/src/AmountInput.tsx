import clsx from 'clsx';
import { parseUSDC, formatUSDC, type AtomicAmount } from '@revalon/types';
import { useMemo } from 'react';

export interface AmountInputProps {
  /** Atomic value (BIGINT string). */
  value: AtomicAmount;
  onChange: (atomic: AtomicAmount) => void;
  unit?: string;
  /** Maximum allowed atomic value (e.g. wallet balance). */
  maxAtomic?: AtomicAmount;
  placeholder?: string;
  disabled?: boolean;
  label?: string;
  hint?: string;
  className?: string;
  /** Show "MAX" button. */
  showMax?: boolean;
}

export function AmountInput({
  value,
  onChange,
  unit = 'USDC',
  maxAtomic,
  placeholder = '0.00',
  disabled = false,
  label,
  hint,
  className,
  showMax = true,
}: AmountInputProps) {
  const display = useMemo(() => {
    if (!value || value === '0') return '';
    return formatUSDC(value, { decimals: 6, compact: true, commas: false });
  }, [value]);

  function handleChange(raw: string) {
    if (raw === '') {
      onChange('0');
      return;
    }
    if (!/^\d*\.?\d{0,6}$/.test(raw)) return;
    try {
      const atomic = parseUSDC(raw);
      onChange(atomic);
    } catch {
      // ignore
    }
  }

  return (
    <div className={clsx('space-y-1.5', className)}>
      {label && (
        <div className="flex items-center justify-between">
          <label className="text-[11px] uppercase tracking-wider text-[var(--revalon-text-muted)]">
            {label}
          </label>
          {maxAtomic && (
            <span className="text-[11px] revalon-mono text-[var(--revalon-text-muted)]">
              max:{' '}
              <span className="text-[var(--revalon-text)]">
                {formatUSDC(maxAtomic, { decimals: 2 })} {unit}
              </span>
            </span>
          )}
        </div>
      )}
      <div
        className={clsx(
          'flex items-center gap-2 rounded-md border border-[var(--revalon-border)] bg-[var(--revalon-surface-muted)] px-3 py-2 transition',
          'focus-within:border-[var(--revalon-accent)]/60 focus-within:ring-1 focus-within:ring-[var(--revalon-accent)]/30',
          disabled && 'opacity-60 pointer-events-none',
        )}
      >
        <input
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={display}
          onChange={(e) => handleChange(e.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          className="flex-1 bg-transparent revalon-mono text-lg outline-none text-[var(--revalon-text)] placeholder:text-[var(--revalon-text-subtle)]"
        />
        {showMax && maxAtomic && (
          <button
            type="button"
            onClick={() => onChange(maxAtomic)}
            className="text-[10px] uppercase tracking-wider rounded border border-[var(--revalon-accent)]/40 px-1.5 py-0.5 text-[var(--revalon-accent)] hover:bg-[var(--revalon-accent)]/10"
          >
            Max
          </button>
        )}
        <span className="text-xs text-[var(--revalon-text-muted)] revalon-mono">{unit}</span>
      </div>
      {hint && <p className="text-[11px] text-[var(--revalon-text-muted)]">{hint}</p>}
    </div>
  );
}
