'use client';

import { Badge } from '@/components/ui/badge';
import { configuredChainLabel } from '@/lib/network';

/** Muted network pill — avoids high-contrast testnet green in page headers. */
export function ChainBadge({ className }: { className?: string }) {
  return (
    <Badge
      variant="default"
      className={`gap-1.5 rounded-full border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_70%,transparent)] px-2.5 py-0.5 font-normal normal-case tracking-normal ${className ?? ''}`}
    >
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--text-faint)]"
        aria-hidden
      />
      <span className="text-[10px] text-[var(--text-faint)]">{configuredChainLabel()}</span>
    </Badge>
  );
}
