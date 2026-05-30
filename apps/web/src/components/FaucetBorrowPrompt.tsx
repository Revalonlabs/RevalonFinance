'use client';

import Link from 'next/link';
import clsx from 'clsx';
import { ArrowRight, HandCoins, PartyPopper, X } from 'lucide-react';

import { surfacePremium } from '@/lib/chrome';
import { FAUCET_BORROW_HREF } from '@/lib/faucet-journey';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export interface FaucetBorrowPromptProps {
  mintedCount?: number;
  onDismiss?: () => void;
  variant?: 'navigate' | 'scroll' | 'portfolio';
  density?: 'card' | 'inline';
  className?: string;
}

/**
 * Post-faucet payoff — collateral is ready, nudge the user to borrow.
 * On /faucet prefer {@link FaucetBorrowDock} (sticky). This card is for
 * /borrow and /portfolio landings. Use variant="portfolio" on /portfolio (no self-link).
 */
export function FaucetBorrowPrompt({
  mintedCount = 1,
  onDismiss,
  variant = 'navigate',
  density = 'card',
  className,
}: FaucetBorrowPromptProps) {
  const positionsLabel = `${mintedCount} position${mintedCount === 1 ? '' : 's'}`;

  if (density === 'inline') {
    return (
      <div
        className={clsx(
          'flex flex-col gap-3 rounded-xl border border-[color-mix(in_srgb,var(--green)_35%,transparent)]',
          'bg-[color-mix(in_srgb,var(--green)_6%,var(--bg-elevated))] px-3 py-3 sm:flex-row sm:items-center',
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <HandCoins className="h-4 w-4 shrink-0 text-[var(--green)]" aria-hidden />
          <p className="text-sm text-[var(--text)]">
            <span className="font-semibold">Collateral ready.</span>{' '}
            <span className="text-[var(--text-muted)]">Borrow against your {positionsLabel}.</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button asChild size="sm" className="rounded-full px-4">
            <Link href={FAUCET_BORROW_HREF}>Borrow now</Link>
          </Button>
          {onDismiss ? (
            <button
              type="button"
              aria-label="Dismiss"
              onClick={onDismiss}
              className="rounded-md p-1 text-[var(--text-faint)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <Card
      className={clsx(
        surfacePremium,
        'overflow-hidden border-[color-mix(in_srgb,var(--green)_40%,transparent)]',
        className,
      )}
    >
      <CardContent className="flex flex-col gap-4 p-5">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--green)_15%,transparent)]">
            <PartyPopper className="h-5 w-5 text-[var(--green)]" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-base font-semibold text-[var(--text)]">
              You&apos;re ready to borrow
            </p>
            <p className="text-sm text-[var(--text-muted)]">
              Test funds claimed and {positionsLabel} minted.{' '}
              {variant === 'portfolio'
                ? 'Request a quote on Borrow — gas is covered.'
                : 'Request a quote below — gas is covered.'}
            </p>
          </div>
          {onDismiss ? (
            <button
              type="button"
              aria-label="Dismiss"
              onClick={onDismiss}
              className="-mr-1 -mt-1 shrink-0 rounded-md p-1.5 text-[var(--text-faint)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
        <div className="flex flex-col items-stretch gap-2 sm:ml-[3.25rem] sm:max-w-xs sm:self-end">
          {variant === 'scroll' ? (
            <Button asChild className="gap-1.5">
              <a href="#borrow-form">
                <HandCoins className="h-4 w-4" aria-hidden />
                Set loan amount
              </a>
            </Button>
          ) : (
            <Button asChild className="gap-1.5">
              <Link href={FAUCET_BORROW_HREF}>
                <HandCoins className="h-4 w-4" aria-hidden />
                Borrow now
              </Link>
            </Button>
          )}
          {variant === 'navigate' ? (
            <Button variant="secondary" asChild className="gap-1.5">
              <Link href="/portfolio">
                View portfolio
                <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
