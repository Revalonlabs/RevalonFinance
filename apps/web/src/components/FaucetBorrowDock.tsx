'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { HandCoins, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Portfolio } from '@revalon/sdk';

import { getClient } from '@/lib/api';
import { FAUCET_BORROW_HREF, markFaucetJourneyComplete } from '@/lib/faucet-journey';
import { Button } from '@/components/ui/button';

const REDIRECT_SECONDS = 7;

export interface FaucetBorrowDockProps {
  mintedCount: number;
  wallet: string | undefined;
  onDismiss: () => void;
}

/**
 * Sticky payoff bar — stays in view after minting even when the user is
 * scrolled into the positions list. Sits above the mobile tab bar.
 */
export function FaucetBorrowDock({ mintedCount, wallet, onDismiss }: FaucetBorrowDockProps) {
  const router = useRouter();
  const qc = useQueryClient();
  const [seconds, setSeconds] = useState(REDIRECT_SECONDS);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    markFaucetJourneyComplete();
  }, []);

  useEffect(() => {
    router.prefetch(FAUCET_BORROW_HREF);
    router.prefetch('/portfolio');
    if (wallet) {
      void qc.prefetchQuery({
        queryKey: ['portfolio', wallet],
        queryFn: () => Portfolio.getPortfolio(getClient(), wallet),
      });
    }
  }, [router, qc, wallet]);

  useEffect(() => {
    if (paused) return undefined;
    if (seconds <= 0) {
      router.push(FAUCET_BORROW_HREF);
      return undefined;
    }
    const id = setTimeout(() => setSeconds((s) => s - 1), 1_000);
    return () => clearTimeout(id);
  }, [seconds, paused, router]);

  const positionsLabel = `${mintedCount} position${mintedCount === 1 ? '' : 's'}`;

  return (
    <div
      role="region"
      aria-label="Ready to borrow"
      className={clsx(
        'fixed inset-x-0 z-50 border-t border-[color-mix(in_srgb,var(--green)_35%,var(--line))]',
        'bg-[color-mix(in_srgb,var(--bg-elevated)_94%,transparent)] backdrop-blur-xl backdrop-saturate-150',
        'shadow-[0_-8px_32px_color-mix(in_srgb,var(--text)_8%,transparent)]',
        'bottom-[calc(3.25rem+env(safe-area-inset-bottom))] md:bottom-0',
      )}
    >
      <div className="mx-auto flex max-w-2xl items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--green)_14%,transparent)] sm:h-10 sm:w-10">
          <HandCoins className="h-4 w-4 text-[var(--green)]" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-[var(--text)]">Ready to borrow</p>
          <p className="truncate text-[11px] text-[var(--text-muted)] sm:text-xs">
            {positionsLabel} minted · gas covered
            {!paused ? (
              <>
                {' · '}
                <button
                  type="button"
                  onClick={() => setPaused(true)}
                  className="underline-offset-2 hover:text-[var(--text)] hover:underline"
                >
                  {seconds}s to borrow
                </button>
              </>
            ) : (
              ' · tap Borrow when ready'
            )}
          </p>
        </div>
        <Button asChild size="sm" className="shrink-0 gap-1.5 rounded-full px-4">
          <Link href={FAUCET_BORROW_HREF}>
            <HandCoins className="h-3.5 w-3.5" aria-hidden />
            Borrow
          </Link>
        </Button>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="shrink-0 rounded-md p-1.5 text-[var(--text-faint)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)]"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
