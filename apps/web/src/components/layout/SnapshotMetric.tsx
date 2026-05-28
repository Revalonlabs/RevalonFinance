'use client';

import type { ReactNode } from 'react';

import { InfoTip } from '@/components/layout/InfoTip';
import { Card, CardContent } from '@/components/ui/card';
import { surfacePremium } from '@/lib/chrome';

export function SnapshotMetric({
  icon,
  label,
  tip,
  value,
  hint,
}: {
  icon: ReactNode;
  label: string;
  tip: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <Card className={surfacePremium}>
      <CardContent className="p-4">
        <div className="flex gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] text-[var(--text-faint)] ring-1 ring-[color-mix(in_srgb,var(--text)_6%,transparent)]">
            {icon}
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
              {label}
              <InfoTip label={label} content={tip} />
            </p>
            <div className="tabular-nums">{value}</div>
            {hint ? <p className="text-[11px] text-[var(--text-faint)]">{hint}</p> : null}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
