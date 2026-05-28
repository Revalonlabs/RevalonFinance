'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import {
  ChevronDown,
  FileText,
  Gem,
  HandCoins,
  Landmark,
  LayoutGrid,
  LogIn,
  LogOut,
  Menu,
  Settings,
  Wallet,
} from 'lucide-react';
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
import { chromeContentMax } from '@/lib/chrome';
import { RealtimeIndicator } from '@/components/layout/RealtimeIndicator';
import { FinancialErrorBoundary } from '@/components/FinancialErrorBoundary';

type NavLink = { label: string; href: string; external?: boolean };

const NAV_ITEMS: NavLink[] = [
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/borrow', label: 'Borrow' },
  { href: '/earn', label: 'Earn' },
];

type MobileTab = { href: string; label: string; icon: typeof LayoutGrid };

/** Primary destinations on the mobile bottom bar — thumb-reachable, always visible. */
const MOBILE_TABS: MobileTab[] = [
  { href: '/portfolio', label: 'Home', icon: LayoutGrid },
  { href: '/borrow', label: 'Borrow', icon: HandCoins },
  { href: '/earn', label: 'Earn', icon: Landmark },
  { href: '/loans', label: 'Loans', icon: FileText },
];

function isActive(pathname: string | null, href: string): boolean {
  if (href === '/portfolio') return pathname === '/portfolio' || pathname === '/';
  return pathname === href || pathname?.startsWith(`${href}/`) === true;
}

function navPillClass(active: boolean) {
  return clsx(
    'shell-nav-link rounded-full px-3 py-1.5 transition-[color,background-color,box-shadow] duration-200',
    active
      ? 'shell-nav-link--active bg-[var(--surface)] shadow-[inset_0_1px_0_0_var(--portfolio-inset)]'
      : 'hover:bg-[color-mix(in_srgb,var(--surface)_55%,transparent)]',
  );
}

function mobileNavLinkClass(active: boolean) {
  return clsx(
    'shell-nav-link block px-2 py-3 transition-colors hover:bg-[var(--surface)]',
    active ? 'shell-nav-link--active' : '',
  );
}

const HOVER_MENU_CLOSE_MS = 160;

/** Radix dropdowns are click-first; bridge hover + portaled content with a short close delay. */
function useHoverDropdownMenu() {
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only bridge hover on devices that actually hover with a fine pointer.
  // On touchscreens a tap fires pointerenter→pointerleave, which would
  // schedule an immediate close and make menu items (e.g. Sign out)
  // impossible to tap. There, fall back to Radix's native click toggling.
  const [hoverCapable] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches,
  );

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
    triggerHoverProps: hoverCapable
      ? {
          onPointerEnter: () => {
            cancelScheduledClose();
            setOpen(true);
          },
          onPointerLeave: scheduleClose,
        }
      : {},
    contentHoverProps: hoverCapable
      ? {
          onPointerEnter: cancelScheduledClose,
          onPointerLeave: scheduleClose,
        }
      : {},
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

  // On the beta gate the only valid action is to redeem an invite. Hide the
  // primary nav (desktop + mobile) so the first screen a trader sees is calm
  // and free of tabs that would just bounce back to the gate.
  const onGate = pathname === '/beta';

  useEffect(() => {
    queueMicrotask(() => {
      setMobileOpen(false);
    });
  }, [pathname]);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg)] text-[var(--text)]">
      <header className="shell-chrome sticky top-0 z-40 border-b border-[color-mix(in_srgb,var(--text)_7%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_82%,transparent)] backdrop-blur-xl backdrop-saturate-150">
        <div
          className={clsx(
            chromeContentMax,
            'mx-auto flex h-[56px] items-center justify-between gap-3 px-4 md:px-6',
          )}
        >
          <Link
            href="/portfolio"
            className="shell-logo shrink-0 rounded-lg px-0.5 py-1 outline-none transition-opacity hover:opacity-[0.92] focus-visible:ring-2 focus-visible:ring-[var(--brand-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-elevated)]"
            aria-label="Revalon Finance home"
          >
            Revalon<sup>Finance</sup>
          </Link>

          <nav
            className={clsx(
              'hidden items-center gap-0.5 md:flex-1 md:justify-center lg:gap-1',
              onGate ? 'md:hidden' : 'md:flex',
            )}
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

          {onGate ? null : (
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
                className="shell-chrome flex w-[min(100vw-1rem,20rem)] flex-col gap-0 overflow-y-auto"
              >
                <SheetHeader className="border-b border-[var(--line)] pb-4 text-left">
                  <SheetTitle className="shell-chrome-menu-label">Menu</SheetTitle>
                </SheetHeader>
                <nav className="flex flex-col py-2" aria-label="More">
                  {[
                    { href: '/faucet', label: 'Faucet' },
                    { href: '/rewards', label: 'Rewards' },
                    { href: '/settings', label: 'Settings' },
                  ].map((n) => (
                    <Link
                      key={n.href}
                      href={n.href}
                      className={mobileNavLinkClass(isActive(pathname, n.href))}
                      onClick={() => setMobileOpen(false)}
                    >
                      {n.label}
                    </Link>
                  ))}
                </nav>
              </SheetContent>
            </Sheet>
          )}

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
                      'shell-chrome-btn flex cursor-pointer items-center gap-2 rounded-full border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[var(--surface)] px-3 py-1.5 shadow-[inset_0_1px_0_0_var(--portfolio-inset)]',
                      'outline-none',
                    )}
                    {...accountMenu.triggerHoverProps}
                  >
                    <Wallet className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden />
                    <span
                      className={clsx(
                        'max-w-[10rem] truncate text-[10px] tracking-[0.08em]',
                        accountLabelMono
                          ? 'shell-chrome-mono normal-case'
                          : 'uppercase text-[var(--text)]',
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
                  className="shell-chrome min-w-[12rem]"
                  {...accountMenu.contentHoverProps}
                >
                  <DropdownMenuItem asChild className="shell-dropdown-item">
                    <Link
                      href="/loans"
                      className={isActive(pathname, '/loans') ? 'shell-nav-link--active' : ''}
                    >
                      <FileText className="mr-2 h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                      Your loans
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild className="shell-dropdown-item">
                    <Link
                      href="/settings"
                      className={isActive(pathname, '/settings') ? 'shell-nav-link--active' : ''}
                    >
                      <Settings className="mr-2 h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
                      Settings
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild className="shell-dropdown-item">
                    <Link href="/rewards" className="flex items-center gap-2">
                      <span className="shell-chrome-mono inline-flex items-center gap-1 rounded-full border border-[#ef9f27]/60 bg-[#faeeda] px-2 py-0.5 text-[9px] font-medium uppercase tracking-[0.12em] text-[#633806]">
                        <Gem className="h-3 w-3" />
                        Gold
                      </span>
                      <span className="shell-nav-link normal-case tracking-[0.08em]">
                        Rewards & tier
                      </span>
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    disabled
                    className="cursor-default opacity-100 focus:bg-transparent"
                  >
                    <span className="shell-chrome-mono text-[9px] leading-relaxed tracking-[0.08em] text-[var(--text-faint)]">
                      Polygon · Amoy testnet
                    </span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="shell-dropdown-item shell-chrome-btn cursor-pointer"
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
                className="shell-chrome-btn rounded-full px-4"
              >
                <LogIn className="mr-1.5 h-3.5 w-3.5" />
                Connect
              </Button>
            )}
          </div>
        </div>
      </header>

      <main
        className={clsx(
          chromeContentMax,
          'mx-auto w-full flex-1 px-4 py-8 md:px-6 md:py-10',
          // Leave room for the mobile bottom tab bar (and the device safe-area)
          // so the last section is never hidden behind it. The gate has no
          // bottom bar, so it gets normal padding.
          onGate
            ? 'pb-[calc(2rem+env(safe-area-inset-bottom))] md:pb-10'
            : 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-10',
        )}
      >
        {/* Top-level boundary so a render error in any route surfaces a
            friendly recovery card instead of crashing the entire shell. */}
        <FinancialErrorBoundary context="route-root">{children}</FinancialErrorBoundary>
      </main>

      {/* Mobile bottom tab bar — native-app feel, thumb-reachable primary nav. */}
      {onGate ? null : (
        <nav
          className="shell-chrome fixed inset-x-0 bottom-0 z-40 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_92%,transparent)] backdrop-blur-xl backdrop-saturate-150 md:hidden"
          style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
          aria-label="Primary"
        >
          <ul className="mx-auto flex max-w-md items-stretch justify-around">
            {MOBILE_TABS.map((tab) => {
              const active = isActive(pathname, tab.href);
              const Icon = tab.icon;
              return (
                <li key={tab.href} className="flex-1">
                  <Link
                    href={tab.href}
                    aria-current={active ? 'page' : undefined}
                    className={clsx(
                      'flex min-h-[3.25rem] flex-col items-center justify-center gap-1 px-1 py-2 transition-colors',
                      active
                        ? 'text-[var(--text)]'
                        : 'text-[var(--text-faint)] hover:text-[var(--text-muted)]',
                    )}
                  >
                    <Icon
                      className="h-[1.35rem] w-[1.35rem]"
                      strokeWidth={active ? 2.1 : 1.75}
                      aria-hidden
                    />
                    <span className="text-[10px] font-medium tracking-wide">{tab.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      <footer className="shell-chrome mt-12 hidden border-t border-[color-mix(in_srgb,var(--text)_7%,transparent)] md:block">
        <div className={clsx(chromeContentMax, 'mx-auto px-4 py-6 md:px-6')}>
          <span className="shell-footer-copy">© Revalon Finance — Floor-aware lending</span>
        </div>
      </footer>
    </div>
  );
}
