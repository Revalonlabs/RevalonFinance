'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { getClient } from '@/lib/api';
import { getBetaAccessToken, isBetaGateEnabled } from '@/lib/beta-access';
import { Invites } from '@revalon/sdk';
import { useMounted } from '@/hooks/useMounted';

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

function isPublicPath(pathname: string | null): boolean {
  if (!pathname) return true;
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function BetaGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const mounted = useMounted();
  const skipGate = useMemo(() => !isBetaGateEnabled() || isPublicPath(pathname), [pathname]);
  const [verified, setVerified] = useState<boolean | null>(() => (skipGate ? true : null));
  const trustedSession =
    mounted &&
    !skipGate &&
    (() => {
      const token = getBetaAccessToken();
      return !!token && sessionStorage.getItem(VERIFIED_TOKEN_KEY) === token;
    })();

  useEffect(() => {
    if (skipGate) return;

    const token = getBetaAccessToken();
    if (!token) {
      router.replace('/beta');
      return;
    }

    // Avoid blocking every navigation: once a token is verified in this browser
    // session, trust it until it changes (or the backend rejects it later).
    if (typeof window !== 'undefined' && sessionStorage.getItem(VERIFIED_TOKEN_KEY) === token) {
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        await Invites.verifyBetaToken(getClient(), token);
        if (!cancelled) {
          if (typeof window !== 'undefined') {
            sessionStorage.setItem(VERIFIED_TOKEN_KEY, token);
          }
          setVerified(true);
        }
      } catch {
        if (!cancelled) {
          if (typeof window !== 'undefined') {
            sessionStorage.removeItem(VERIFIED_TOKEN_KEY);
          }
          router.replace('/beta');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [skipGate, pathname, router]);

  const ready = skipGate || verified === true || trustedSession;

  if (!ready) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-[var(--text-muted)]">
        Checking beta access…
      </div>
    );
  }
  return <>{children}</>;
}
