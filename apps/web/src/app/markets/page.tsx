'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { REVALON_MARKETS_URL } from '@/lib/external-urls';
import { Button } from '@/components/ui/button';

/**
 * Visiting `/markets` locally opens the hosted Markets UI in a new tab.
 * Popup blockers may block automatic opens; the fallback link always works.
 */
export default function MarketsOpenPage() {
  useEffect(() => {
    window.open(REVALON_MARKETS_URL, '_blank', 'noopener,noreferrer');
  }, []);

  return (
    <div className="max-w-lg space-y-4">
      <p className="eyebrow">Markets</p>
      <h1 className="text-3xl">Opening in a new tab…</h1>
      <p className="text-[var(--text-muted)] text-sm">
        If a new tab did not open (browser popup blocker), use the button below.
      </p>
      <p>
        <Button asChild>
          <a href={REVALON_MARKETS_URL} target="_blank" rel="noopener noreferrer">
            <span className="inline-flex items-center gap-2">
              Open Markets
              <ExternalLink className="h-4 w-4 opacity-80" aria-hidden />
            </span>
          </a>
        </Button>
      </p>
      <p className="text-sm text-[var(--text-faint)]">
        <Link href="/portfolio" className="underline hover:text-[var(--text)]">
          ← Back to Portfolio
        </Link>
      </p>
    </div>
  );
}
