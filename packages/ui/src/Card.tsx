import clsx from 'clsx';
import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  glow?: boolean;
  /** Reduce padding for tight grids. */
  compact?: boolean;
}

export function Card({
  title,
  subtitle,
  actions,
  glow = false,
  compact = false,
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      {...rest}
      className={clsx(
        'relative rounded-xl border border-[var(--revalon-border)] bg-[var(--revalon-surface)]',
        'shadow-[0_0_0_1px_rgba(255,255,255,0.02)]',
        glow &&
          'before:absolute before:inset-[-1px] before:rounded-xl before:p-[1px] before:bg-[var(--revalon-gradient)] before:opacity-30 before:-z-10 before:content-[""]',
        className,
      )}
    >
      {(title || actions) && (
        <header
          className={clsx(
            'flex items-start justify-between gap-4 border-b border-[var(--revalon-border)]',
            compact ? 'px-4 py-3' : 'px-5 py-4',
          )}
        >
          <div className="space-y-0.5">
            {title && (
              <h3 className="text-sm font-medium text-[var(--revalon-text)] tracking-wide uppercase">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-xs text-[var(--revalon-text-muted)]">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={compact ? 'px-4 py-3' : 'px-5 py-4'}>{children}</div>
    </div>
  );
}

export function StatTile({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'default' | 'accent' | 'success' | 'danger';
}) {
  const toneCls =
    tone === 'accent'
      ? 'text-[var(--revalon-accent)]'
      : tone === 'success'
        ? 'text-[var(--revalon-success)]'
        : tone === 'danger'
          ? 'text-[var(--revalon-danger)]'
          : 'text-[var(--revalon-text)]';
  return (
    <div className="rounded-lg border border-[var(--revalon-border)] bg-[var(--revalon-surface-muted)]/40 px-4 py-3">
      <div className="text-[10px] uppercase tracking-[0.18em] text-[var(--revalon-text-muted)]">
        {label}
      </div>
      <div className={clsx('mt-1 revalon-mono text-xl font-medium', toneCls)}>{value}</div>
      {hint && (
        <div className="mt-1 text-[11px] text-[var(--revalon-text-subtle)]">{hint}</div>
      )}
    </div>
  );
}
