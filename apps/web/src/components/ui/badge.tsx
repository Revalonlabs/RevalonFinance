import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] mono',
  {
    variants: {
      variant: {
        default: 'border-[var(--line)] bg-[var(--surface)] text-[var(--text-muted)]',
        success: 'border-[#97c459] bg-[#eaf3de] text-[#27500a]',
        warning: 'border-[#ef9f27] bg-[#faeeda] text-[#633806]',
        info: 'border-[color-mix(in_srgb,var(--blue)_45%,transparent)] bg-[color-mix(in_srgb,var(--blue)_15%,transparent)] text-[var(--blue)]',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
