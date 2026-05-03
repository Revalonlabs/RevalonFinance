'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { usePrivy } from '@privy-io/react-auth';
import clsx from 'clsx';

const NAV = [
  { href: '/', label: 'Overview' },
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
      <header className="border-b border-revalon-line/70 bg-revalon-ink/70 backdrop-blur-md sticky top-0 z-30">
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
            <span className="text-xs text-revalon-300/70 ml-2 px-2 py-0.5 rounded bg-revalon-700/30 border border-revalon-700/40">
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
                <span className="hidden sm:inline mono text-xs text-revalon-300/80">
                  {wallet ? `${wallet.slice(0, 6)}…${wallet.slice(-4)}` : 'No wallet'}
                </span>
                <button onClick={() => logout()} className="btn-ghost text-sm">
                  Sign out
                </button>
              </>
            ) : (
              <button onClick={() => login()} className="btn-primary text-sm" disabled={!ready}>
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-6 py-10">{children}</main>

      <footer className="border-t border-revalon-line/70 mt-12">
        <div className="max-w-7xl mx-auto px-6 py-6 text-xs text-revalon-300/70 flex items-center justify-between">
          <span>© Revalon Finance — Floor-aware lending</span>
          <span className="mono">{process.env.NEXT_PUBLIC_API_URL || 'localhost:8080'}</span>
        </div>
      </footer>
    </div>
  );
}
