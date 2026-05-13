import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const toggleVariants = cva(
  'inline-flex items-center justify-center rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--blue)] disabled:pointer-events-none disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-transparent hover:bg-[var(--surface)]',
        outline: 'border border-[var(--line)] bg-[var(--bg-elevated)] hover:bg-[var(--surface)]',
      },
      size: {
        default: 'h-10 px-3',
        sm: 'h-9 px-2.5',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ToggleProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof toggleVariants> {
  pressed?: boolean;
}

export function Toggle({ className, variant, size, pressed, ...props }: ToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      data-state={pressed ? 'on' : 'off'}
      className={cn(
        toggleVariants({ variant, size }),
        pressed && 'bg-[var(--text)] text-[var(--bg)] hover:bg-[var(--text)]',
        className,
      )}
      {...props}
    />
  );
}
