import clsx from 'clsx';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  leftIcon,
  rightIcon,
  fullWidth,
  disabled,
  children,
  className,
  ...rest
}: ButtonProps) {
  const sizeCls =
    size === 'sm'
      ? 'h-8 px-3 text-xs'
      : size === 'lg'
        ? 'h-12 px-6 text-base'
        : 'h-10 px-4 text-sm';

  const variantCls =
    variant === 'primary'
      ? 'bg-[var(--revalon-gradient)] text-white hover:brightness-110'
      : variant === 'secondary'
        ? 'bg-[var(--revalon-surface-muted)] text-[var(--revalon-text)] border border-[var(--revalon-border)] hover:border-[var(--revalon-accent)]/50 hover:bg-[var(--revalon-surface)]'
        : variant === 'danger'
          ? 'bg-[var(--revalon-danger)] text-white hover:brightness-110'
          : 'bg-transparent text-[var(--revalon-text-muted)] hover:text-[var(--revalon-text)]';

  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-all',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--revalon-accent)]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--revalon-bg)]',
        sizeCls,
        variantCls,
        fullWidth && 'w-full',
        className,
      )}
    >
      {loading ? (
        <span className="inline-block h-3 w-3 rounded-full border-2 border-current border-t-transparent animate-spin" />
      ) : (
        leftIcon
      )}
      {children}
      {!loading && rightIcon}
    </button>
  );
}
