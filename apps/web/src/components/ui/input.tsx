import * as React from 'react';
import { cn } from '@/lib/utils';

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

const Input = React.forwardRef<HTMLInputElement, InputProps>(({ className, ...props }, ref) => {
  return (
    <input
      ref={ref}
      className={cn(
        'flex h-10 w-full rounded-lg border px-3 py-2 text-sm transition-colors',
        'border-[var(--line)] bg-[var(--surface)] text-[var(--text)]',
        'placeholder:text-[var(--text-faint)] focus-visible:outline-none',
        'focus-visible:ring-2 focus-visible:ring-[var(--blue)]/40',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
});

Input.displayName = 'Input';

export { Input };
