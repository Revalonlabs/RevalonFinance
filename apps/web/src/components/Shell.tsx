'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { usePrivy } from '@privy-io/react-auth';
import { LogIn, LogOut, Wallet } from 'lucide-react';
import clsx from 'clsx';
import { Button } from '@/components/ui/button';

const NAV = [
  { href: '/', label: 'Overview' },
  { href: '/faucet', label: 'Faucet' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/borrow', label: 'Borrow' },
  { href: '/loans', label: 'Loans' },
  { href: '/earn', label: 'Earn' },
  { href: '/kalshi', label: 'Kalshi' },
  { href: '/admin', label: 'Admin' },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { ready, authenticated, login, logout, user } = usePrivy();

  const wallet =
    user?.wallet?.address ??
    user?.linkedAccounts?.find((a) => a.type === 'wallet')?.address;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-zinc-900 bg-black/92 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto flex items-center justify-between px-6 h-16">
          <Link href="/" className="flex items-center gap-2">
            <Image
              src="/RevalonLogo.jpg"
              alt="Revalon"
              width={28}
              height={28}
              priority
              className="h-7 w-7 rounded-lg shadow-glow"
            />
            <span className="font-semibold tracking-tight text-white text-lg">Revalon</span>
            <span className="text-xs text-zinc-400 ml-2 px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800">
              Amoy testnet
            </span>
          </Link>
          <nav className="hidden md:flex items-center gap-1">
            {NAV.map((n) => {
              const active =
                n.href === '/' ? pathname === '/' : pathname?.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={clsx('tab', active && 'is-active')}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-2">
            {ready && authenticated ? (
              <>
                <span className="hidden sm:inline mono text-xs text-zinc-400 items-center gap-1 sm:flex">
                  <Wallet className="h-3.5 w-3.5 text-zinc-500" />
                  {wallet ? `${wallet.slice(0, 6)}…${wallet.slice(-4)}` : 'No wallet'}
                </span>
                <Button onClick={() => logout()} variant="ghost" size="sm">
                  <LogOut className="mr-1 h-3.5 w-3.5" />
                  Sign out
                </Button>
              </>
            ) : (
              <Button onClick={() => login()} variant="default" size="sm" disabled={!ready}>
                <LogIn className="mr-1 h-3.5 w-3.5" />
                Sign in
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-6 py-8 md:py-10">{children}</main>

      <footer className="border-t border-zinc-900 mt-12">
        <div className="max-w-7xl mx-auto px-6 py-6 text-xs text-zinc-500 flex items-center justify-between">
          <span>© Revalon Finance — Floor-aware lending</span>
          <span className="mono">{process.env.NEXT_PUBLIC_API_URL || 'localhost:8080'}</span>
        </div>
      </footer>
    </div>
  );
}
