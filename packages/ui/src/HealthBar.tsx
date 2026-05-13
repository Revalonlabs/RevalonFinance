import clsx from 'clsx';

export interface HealthBarProps {
  /** Health factor as decimal string. 1.0 = at LTV, >1 = healthy, <1 = liquidatable. */
  healthFactor: string;
  /** Visual cap to keep bar within bounds. Default 2.0. */
  cap?: number;
  className?: string;
}

export function HealthBar({ healthFactor, cap = 2, className }: HealthBarProps) {
  const hf = Number(healthFactor);
  const clamped = Math.max(0, Math.min(cap, isFinite(hf) ? hf : 0));
  const pct = (clamped / cap) * 100;

  const tone =
    hf >= 1.5
      ? 'bg-[var(--revalon-success)]'
      : hf >= 1.1
        ? 'bg-[var(--revalon-accent)]'
        : hf >= 1.0
          ? 'bg-[var(--revalon-warn)]'
          : 'bg-[var(--revalon-danger)]';

  return (
    <div className={clsx('w-full', className)}>
      <div className="flex justify-between text-xs revalon-mono mb-1">
        <span className="text-[var(--revalon-text-muted)]">health factor</span>
        <span
          className={clsx(
            hf >= 1.0 ? 'text-[var(--revalon-text)]' : 'text-[var(--revalon-danger)]',
          )}
        >
          {isFinite(hf) ? hf.toFixed(2) : '—'}
        </span>
      </div>
      <div className="h-1.5 bg-[var(--revalon-surface-muted)] rounded-full overflow-hidden border border-[var(--revalon-border)]">
        <div
          className={clsx('h-full transition-[width] duration-500 ease-out', tone)}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="flex justify-between text-[10px] revalon-mono text-[var(--revalon-text-subtle)] mt-1">
        <span>liquidatable</span>
        <span className="absolute" style={{ left: '50%' }}>
          1.00
        </span>
        <span>{cap.toFixed(1)}+</span>
      </div>
    </div>
  );
}
