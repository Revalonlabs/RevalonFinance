'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { ChevronDown, FileText, Gem, LogIn, LogOut, Menu, Settings, Wallet } from 'lucide-react';
import clsx from 'clsx';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useAccountDisplayLabel } from '@/hooks/useAccountDisplayLabel';
import { useMounted } from '@/hooks/useMounted';
import { REVALON_MARKETS_URL } from '@/lib/external-urls';
import { chromeContentMax } from '@/lib/chrome';
import { RealtimeIndicator } from '@/components/layout/RealtimeIndicator';
import { FinancialErrorBoundary } from '@/components/FinancialErrorBoundary';

type NavLink = { label: string; href: string; external?: boolean };

const NAV_ITEMS: NavLink[] = [
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/borrow', label: 'Borrow' },
  { href: '/earn', label: 'Earn' },
  { href: REVALON_MARKETS_URL, label: 'Markets', external: true },
];

function isActive(pathname: string | null, href: string): boolean {
  if (href === '/portfolio') return pathname === '/portfolio' || pathname === '/';
  return pathname === href || pathname?.startsWith(`${href}/`) === true;
}

function navPillClass(active: boolean) {
  return clsx(
    'rounded-full px-3 py-1.5 text-sm font-medium tracking-tight transition-[color,background-color,box-shadow] duration-200',
    active
      ? 'bg-[var(--surface)] text-[var(--text)] shadow-[inset_0_1px_0_0_var(--portfolio-inset)]'
      : 'text-[var(--text-muted)] hover:bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] hover:text-[var(--text)]',
  );
}

const HOVER_MENU_CLOSE_MS = 160;

/** Radix dropdowns are click-first; bridge hover + portaled content with a short close delay. */
function useHoverDropdownMenu() {
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (closeTimerRef.current != null) clearTimeout(closeTimerRef.current);
    },
    [],
  );

  const cancelScheduledClose = () => {
    if (closeTimerRef.current != null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelScheduledClose();
    closeTimerRef.current = setTimeout(() => {
      setOpen(false);
      closeTimerRef.current = null;
    }, HOVER_MENU_CLOSE_MS);
  };

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) cancelScheduledClose();
  };

  return {
    open,
    onOpenChange,
    triggerHoverProps: {
      onPointerEnter: () => {
        cancelScheduledClose();
        setOpen(true);
      },
      onPointerLeave: scheduleClose,
    },
    contentHoverProps: {
      onPointerEnter: cancelScheduledClose,
      onPointerLeave: scheduleClose,
    },
  } as const;
}

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { ready: privyReady, authenticated: privyAuthed, login, logout } = usePrivy();
  const { primary: accountLabel, isMonospace: accountLabelMono } = useAccountDisplayLabel();
  const [mobileOpen, setMobileOpen] = useState(false);
  const accountMenu = useHoverDropdownMenu();

  // Privy initializes `ready` / `authenticated` synchronously on the client
  // from cookies, but those are `false` during SSR. Gating with `mounted`
  // keeps the SSR markup and the first client render identical (both report
  // ready=false / authenticated=false) so React doesn't throw a hydration
  // mismatch on the Connect button's `disabled` attribute. After mount,
  // `ready` / `authenticated` flip to Privy's real values on the next render.
  const mounted = useMounted();
  const ready = mounted && privyReady;
  const authenticated = mounted && privyAuthed;

  useEffect(() => {
    queueMicrotask(() => {
      setMobileOpen(false);
    });
  }, [pathname]);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-40 border-b border-[color-mix(in_srgb,var(--text)_7%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_82%,transparent)] backdrop-blur-xl backdrop-saturate-150">
        <div
          className={clsx(
            chromeContentMax,
            'mx-auto flex h-[56px] items-center justify-between gap-3 px-4 md:px-6',
          )}
        >
          <Link
            href="/portfolio"
            className="group shrink-0 rounded-lg px-0.5 py-1 outline-none transition-opacity hover:opacity-[0.92] focus-visible:ring-2 focus-visible:ring-[var(--brand-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)]"
            aria-label="Revalon Finance home"
          >
            <span
              className="flex min-w-0 items-baseline gap-1.5 sm:gap-2 [font-family:var(--font-syne),var(--font-epilogue),system-ui,sans-serif]"
              aria-hidden
            >
              <span className="truncate text-[17px] font-extrabold leading-none tracking-[-0.04em] text-black sm:text-[18px] dark:text-white">
                Revalon
              </span>
              <span className="truncate text-[11px] font-medium uppercase leading-none tracking-[0.2em] text-[var(--text-muted)] sm:text-[12px]">
                Finance
              </span>
            </span>
          </Link>

          <nav
            className="hidden items-center gap-0.5 md:flex md:flex-1 md:justify-center lg:gap-1"
            aria-label="Main"
          >
            {NAV_ITEMS.map((n) => {
              const active = !n.external && isActive(pathname, n.href);
              if (n.external) {
                return (
                  <a
                    key={n.href}
                    href={n.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={navPillClass(false)}
                  >
                    {n.label}
                  </a>
                );
              }
              return (
                <Link key={n.href} href={n.href} className={navPillClass(active)}>
                  {n.label}
                </Link>
              );
            })}
          </nav>

          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="shrink-0 rounded-full p-2 md:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5 text-[var(--text)]" aria-hidden />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="right"
              className="flex w-[min(100vw-1rem,20rem)] flex-col gap-0 overflow-y-auto"
            >
              <SheetHeader className="border-b border-[var(--line)] pb-4 text-left">
                <SheetTitle className="text-base">Menu</SheetTitle>
              </SheetHeader>
              <nav className="flex flex-col py-2" aria-label="Mobile">
                {[
                  ...NAV_ITEMS,
                  { href: '/loans', label: 'Your loans' },
                  { href: '/settings', label: 'Settings' },
                ].map((n) =>
                  n.external ? (
                    <a
                      key={n.href}
                      href={n.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 py-3 text-sm font-medium text-[var(--text-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)]"
                      onClick={() => setMobileOpen(false)}
                    >
                      {n.label}
                    </a>
                  ) : (
                    <Link
                      key={n.href}
                      href={n.href}
                      className={clsx(
                        'px-2 py-3 text-sm font-medium transition-colors hover:bg-[var(--surface)]',
                        isActive(pathname, n.href)
                          ? 'text-[var(--text)]'
                          : 'text-[var(--text-muted)] hover:text-[var(--text)]',
                      )}
                      onClick={() => setMobileOpen(false)}
                    >
                      {n.label}
                    </Link>
                  ),
                )}
              </nav>
            </SheetContent>
          </Sheet>

          <div className="flex shrink-0 items-center gap-2">
            {ready && authenticated ? (
              <RealtimeIndicator className="mr-1 hidden md:inline-flex" />
            ) : null}
            {ready && authenticated ? (
              <DropdownMenu
                modal={false}
                open={accountMenu.open}
                onOpenChange={accountMenu.onOpenChange}
              >
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className={clsx(
                      'flex cursor-pointer items-center gap-2 rounded-full border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[var(--surface)] px-3 py-1.5 shadow-[inset_0_1px_0_0_var(--portfolio-inset)]',
                      'outline-none',
                    )}
                    {...accountMenu.triggerHoverProps}
                  >
                    <Wallet className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden />
                    <span
                      className={clsx(
                        'max-w-[10rem] truncate text-xs text-[var(--text)]',
                        accountLabelMono ? 'mono' : 'font-medium tracking-tight',
                      )}
                    >
                      {accountLabel}
                    </span>
                    <ChevronDown
                      className="h-3 w-3 shrink-0 text-[var(--text-faint)]"
                      aria-hidden
                    />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  sideOffset={2}
                  className="min-w-[12rem]"
                  {...accountMenu.contentHoverProps}
                >
                  <DropdownMenuItem asChild>
                    <Link
                      href="/loans"
                      className={isActive(pathname, '/loans') ? 'text-[var(--text)]' : ''}
                    >
                      <FileText className="mr-2 h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                      Your loans
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link
                      href="/settings"
                      className={isActive(pathname, '/settings') ? 'text-[var(--text)]' : ''}
                    >
                      <Settings className="mr-2 h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                      Settings
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link href="/rewards" className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#ef9f27]/60 bg-[#faeeda] px-2 py-0.5 text-[11px] font-medium text-[#633806]">
                        <Gem className="h-3 w-3" />
                        Gold
                      </span>
                      <span className="text-[var(--text-muted)]">Rewards & tier</span>
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled
                    className="cursor-default opacity-100 focus:bg-transparent"
                  >
                    <span className="mono text-[10px] leading-relaxed text-[var(--text-faint)]">
                      Polygon · Amoy testnet
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="font-mono text-xs"
                    onSelect={(e) => {
                      e.preventDefault();
                      logout();
                    }}
                  >
                    <LogOut className="mr-2 h-3.5 w-3.5" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button
                onClick={() => login()}
                variant="default"
                size="sm"
                disabled={!ready}
                className="rounded-full px-4 text-sm"
              >
                <LogIn className="mr-1.5 h-3.5 w-3.5" />
                Connect
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className={clsx(chromeContentMax, 'mx-auto w-full flex-1 px-4 py-8 md:px-6 md:py-10')}>
        {/* Top-level boundary so a render error in any route surfaces a
            friendly recovery card instead of crashing the entire shell. */}
        <FinancialErrorBoundary context="route-root">{children}</FinancialErrorBoundary>
      </main>

      <footer className="mt-12 border-t border-[color-mix(in_srgb,var(--text)_7%,transparent)]">
        <div
          className={clsx(
            chromeContentMax,
            'mx-auto flex flex-col gap-1 px-4 py-6 text-xs text-[var(--text-faint)] sm:flex-row sm:items-center sm:justify-between md:px-6',
          )}
        >
          <span>© Revalon Finance — Floor-aware lending</span>
          <span className="mono">
            Amoy testnet · {process.env.NEXT_PUBLIC_API_URL || 'localhost:8080'}
          </span>
        </div>
      </footer>
    </div>
  );
}
