'use client';

import type { ReactNode } from 'react';

import { InfoTip } from '@/components/layout/InfoTip';

export function InlineGlance({
  label,
  tip,
  value,
}: {
  label: string;
  tip?: string;
  value: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
        {label}
        {tip ? <InfoTip label={label} content={tip} /> : null}
      </p>
      <div className="tabular-nums">{value}</div>
    </div>
  );
}
