'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { ChevronDown, Gem, LogIn, LogOut, Menu, Settings, Wallet } from 'lucide-react';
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
import { REVALON_MARKETS_URL } from '@/lib/external-urls';
import { chromeContentMax } from '@/lib/chrome';

type NavLink = { label: string; href: string; external?: boolean };

const NAV_PRIMARY: NavLink[] = [
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/borrow', label: 'Borrow' },
  { href: '/earn', label: 'Earn' },
  { href: '/rewards', label: 'Rewards' },
];

const NAV_MORE: NavLink[] = [
  { href: REVALON_MARKETS_URL, label: 'Markets', external: true },
  { href: '/loans', label: 'Loans' },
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
  const { ready, authenticated, login, logout } = usePrivy();
  const { primary: accountLabel, isMonospace: accountLabelMono } = useAccountDisplayLabel();
  const [mobileOpen, setMobileOpen] = useState(false);
  const moreMenu = useHoverDropdownMenu();
  const accountMenu = useHoverDropdownMenu();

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
            className="flex shrink-0 items-center gap-2.5 rounded-full outline-none"
          >
            <Image
              src="/RevalonLogo.jpg"
              alt=""
              width={28}
              height={28}
              priority
              className="h-7 w-7 rounded-full border border-[color-mix(in_srgb,var(--text)_10%,transparent)] shadow-[0_1px_0_0_var(--portfolio-inset)]"
            />
            <span className="text-[17px] font-bold leading-none tracking-tight [font-family:var(--font-syne),var(--font-epilogue),system-ui,sans-serif]">
              Revalon
            </span>
          </Link>

          <nav
            className="hidden items-center gap-0.5 md:flex md:flex-1 md:justify-center lg:gap-1"
            aria-label="Main"
          >
            {NAV_PRIMARY.map((n) => {
              const active = isActive(pathname, n.href);
              return (
                <Link key={n.href} href={n.href} className={navPillClass(active)}>
                  {n.label}
                </Link>
              );
            })}
            <DropdownMenu modal={false} open={moreMenu.open} onOpenChange={moreMenu.onOpenChange}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className={clsx(
                    'flex items-center gap-0.5 rounded-full px-3 py-1.5 text-sm font-medium tracking-tight text-[var(--text-muted)] outline-none transition-colors hover:text-[var(--text)]',
                  )}
                  {...moreMenu.triggerHoverProps}
                >
                  More
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" aria-hidden />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                sideOffset={2}
                className="min-w-[10.5rem]"
                {...moreMenu.contentHoverProps}
              >
                {NAV_MORE.map((n) =>
                  n.external ? (
                    <DropdownMenuItem key={n.href} asChild>
                      <a href={n.href} target="_blank" rel="noopener noreferrer">
                        {n.label}
                      </a>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem key={n.href} asChild>
                      <Link
                        href={n.href}
                        className={isActive(pathname, n.href) ? 'text-[var(--text)]' : ''}
                      >
                        {n.label}
                      </Link>
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>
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
                {[...NAV_PRIMARY, ...NAV_MORE, { href: '/settings', label: 'Settings' }].map((n) =>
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
        {children}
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
