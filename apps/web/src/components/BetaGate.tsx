'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { getClient } from '@/lib/api';
import { clearBetaAccessToken, getBetaAccessToken, isBetaGateEnabled } from '@/lib/beta-access';
import { isAdminWallet } from '@/lib/network';
import { Invites } from '@revalon/sdk';
import { useMounted } from '@/hooks/useMounted';
import { useWalletAddress } from '@/hooks/useWallet';

const PUBLIC_PREFIXES = [
  '/beta',
  '/analytics',
  '/api',
  '/_next',
  '/favicon',
  '/robots',
  '/sitemap',
];
const VERIFIED_TOKEN_KEY = 'revalon_beta_verified_token';
const VERIFIED_WALLET_KEY = 'revalon_beta_verified_wallet';

function isPublicPath(pathname: string | null): boolean {
  if (!pathname) return true;
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function walletsMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

export function BetaGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const mounted = useMounted();
  const wallet = useWalletAddress();
  const adminBypass = mounted && isAdminWallet(wallet);
  const skipGate = useMemo(
    () => !isBetaGateEnabled() || isPublicPath(pathname) || adminBypass,
    [pathname, adminBypass],
  );
  const [verified, setVerified] = useState<boolean | null>(() => (skipGate ? true : null));

  const trustedSession =
    mounted &&
    !skipGate &&
    (() => {
      const token = getBetaAccessToken();
      const verifiedWallet = sessionStorage.getItem(VERIFIED_WALLET_KEY);
      return (
        !!token &&
        !!wallet &&
        sessionStorage.getItem(VERIFIED_TOKEN_KEY) === token &&
        walletsMatch(verifiedWallet ?? undefined, wallet)
      );
    })();

  const hasBetaToken = mounted && !skipGate && !!getBetaAccessToken();
  // Token redeemed but wallet not connected yet — show the app shell (Connect
  // CTA) instead of an infinite spinner. Wallet-bound verify runs once Privy
  // exposes an address.
  const awaitingWalletConnect = hasBetaToken && !wallet;

  useEffect(() => {
    if (skipGate) return;

    const token = getBetaAccessToken();
    if (!token) {
      router.replace('/beta');
      return;
    }

    // Wait until Privy exposes the active wallet — beta tokens are wallet-bound.
    if (!wallet) return;

    const cachedToken = sessionStorage.getItem(VERIFIED_TOKEN_KEY);
    const cachedWallet = sessionStorage.getItem(VERIFIED_WALLET_KEY);
    if (cachedToken === token && walletsMatch(cachedWallet ?? undefined, wallet)) {
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await Invites.verifyBetaToken(getClient(), token);
        if (cancelled) return;
        if (!walletsMatch(res.wallet, wallet)) {
          clearBetaAccessToken();
          router.replace('/beta');
          return;
        }
        sessionStorage.setItem(VERIFIED_TOKEN_KEY, token);
        sessionStorage.setItem(VERIFIED_WALLET_KEY, wallet.toLowerCase());
        setVerified(true);
      } catch {
        if (!cancelled) {
          clearBetaAccessToken();
          router.replace('/beta');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [skipGate, pathname, router, wallet]);

  const ready = skipGate || verified === true || trustedSession || awaitingWalletConnect;

  if (!ready) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-[var(--text-muted)]">
        Checking beta access…
      </div>
    );
  }
  return <>{children}</>;
}
