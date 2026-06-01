'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowRight, Check, KeyRound, Lock, ShieldCheck, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getClient } from '@/lib/api';
import { toUserMessage } from '@/lib/api-errors';
import { clearBetaAccessToken, getBetaAccessToken, persistBetaSession } from '@/lib/beta-access';
import { Invites } from '@revalon/sdk';
import { useWalletAddress } from '@/hooks/useWallet';
import { useEnsureAmoyChain } from '@/hooks/useEnsureAmoyChain';
import { configuredChainLabel, isAdminWallet } from '@/lib/network';
import { surfacePremium } from '@/lib/chrome';

const REQUEST_ACCESS_URL = 'https://www.revalon.finance/request-access';

/** 0x0a19…8eD5 — keep the gate calm; full address is noise on a phone. */
function shortAddress(addr: string): string {
  return addr.length > 12 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

export default function BetaAccessPage() {
  return (
    <Suspense fallback={null}>
      <BetaAccessInner />
    </Suspense>
  );
}

function walletsMatch(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return a.toLowerCase() === b.toLowerCase();
}

function BetaAccessInner() {
  const { login, authenticated, ready } = usePrivy();
  const wallet = useWalletAddress();
  const { onAppChain, switching, switchToAppChain } = useEnsureAmoyChain(authenticated && ready);
  const router = useRouter();
  const searchParams = useSearchParams();
  // Prefill from a shared/emailed link: /beta?code=REVALON8
  const [code, setCode] = useState(() => (searchParams.get('code') ?? '').trim().toUpperCase());
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [checkingAccess, setCheckingAccess] = useState(false);
  const accessCheckKey = useRef<string | null>(null);

  // Valid stored token → redirect. Expired/missing token → restore from DB/chain.
  useEffect(() => {
    if (!ready || !authenticated || !wallet) return;

    // Admin ops wallets never need an invite code (mirrors /admin guard).
    if (isAdminWallet(wallet)) {
      router.replace('/portfolio');
      return;
    }

    const runKey = wallet.toLowerCase();
    if (accessCheckKey.current === runKey) return;
    accessCheckKey.current = runKey;

    let cancelled = false;
    setCheckingAccess(true);

    (async () => {
      const token = getBetaAccessToken();
      if (token) {
        try {
          const res = await Invites.verifyBetaToken(getClient(), token);
          if (cancelled) return;
          if (walletsMatch(res.wallet, wallet)) {
            persistBetaSession(token, wallet);
            router.replace('/portfolio');
            return;
          }
        } catch {
          // Fall through to restore.
        }
        if (!cancelled) clearBetaAccessToken();
      }

      try {
        const res = await Invites.restoreBetaAccess(getClient(), { walletAddress: wallet });
        if (cancelled) return;
        persistBetaSession(res.betaAccessToken, wallet);
        router.replace('/portfolio');
      } catch {
        // New wallet or never redeemed — show invite form.
      } finally {
        if (!cancelled) setCheckingAccess(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, authenticated, wallet, router]);

  async function redeem() {
    setError(null);
    if (!wallet) {
      setError('Sign in first, then redeem your invite.');
      return;
    }
    if (!onAppChain) {
      setError(`Switch to ${configuredChainLabel()} in your wallet, then try again.`);
      try {
        await switchToAppChain();
      } catch {
        /* banner / hook surfaces wallet-specific guidance */
      }
      return;
    }
    const trimmed = code.trim().toUpperCase();
    if (trimmed.length < 6) {
      setError('Enter your invite code.');
      return;
    }
    setPending(true);
    try {
      const res = await Invites.redeemInvite(getClient(), {
        code: trimmed,
        walletAddress: wallet,
      });
      persistBetaSession(res.betaAccessToken, wallet);
      router.replace('/portfolio');
    } catch (e) {
      setError(toUserMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100vh-9rem)] w-full max-w-md flex-col justify-center py-8">
      <div className={`reveal-section reveal-d-1 ${surfacePremium} p-6 sm:p-8`}>
        {/* Brand lockup */}
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--brand)_12%,var(--surface))] text-[var(--brand)] ring-1 ring-[color-mix(in_srgb,var(--brand)_30%,transparent)]">
          <Lock className="h-5 w-5" strokeWidth={2} aria-hidden />
        </div>

        <p className="mt-6 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.18em] text-[var(--brand)]">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--brand)]" aria-hidden />
          Private beta
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-[var(--text)]">
          Enter your invite
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-[var(--text-muted)]">
          Revalon is in a closed beta on Polygon Amoy. Sign in with email or Google for the
          smoothest setup — or connect MetaMask and approve the switch to Amoy testnet when
          prompted.
        </p>

        {/* Trust signals — replaces the dense paragraph */}
        <ul className="mt-5 flex flex-wrap gap-2">
          {[
            { icon: KeyRound, label: 'Invite only' },
            { icon: ShieldCheck, label: 'Allowlisted wallets' },
            { icon: Wallet, label: 'Polygon Amoy' },
          ].map(({ icon: Icon, label }) => (
            <li
              key={label}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_60%,transparent)] px-2.5 py-1 text-[11px] text-[var(--text-muted)]"
            >
              <Icon className="h-3 w-3 text-[var(--text-faint)]" aria-hidden />
              {label}
            </li>
          ))}
        </ul>

        {/* Action zone */}
        <div className="mt-7 space-y-4">
          {!ready || checkingAccess ? (
            <div className="space-y-3">
              <div className="h-12 animate-pulse rounded-xl bg-[var(--surface)]" aria-hidden />
              <p className="text-center text-[13px] text-[var(--text-faint)]">
                {checkingAccess ? 'Checking beta access…' : 'Loading…'}
              </p>
            </div>
          ) : !authenticated ? (
            <>
              <Button
                type="button"
                size="lg"
                className="h-12 w-full rounded-xl text-[15px]"
                onClick={() => login()}
              >
                <Wallet className="mr-2 h-4 w-4" aria-hidden />
                Sign in to redeem
              </Button>
              <p className="text-center text-[13px] text-[var(--text-faint)]">
                Email or Google recommended · MetaMask users: approve switch to Polygon Amoy
              </p>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <label
                  htmlFor="beta-invite-code"
                  className="block text-[11px] font-medium uppercase tracking-wider text-[var(--text-faint)]"
                >
                  Invite code
                </label>
                <Input
                  id="beta-invite-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !pending) void redeem();
                  }}
                  placeholder="REVALON8"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  inputMode="text"
                  aria-invalid={!!error}
                  className="h-14 rounded-xl text-center font-mono text-lg uppercase tracking-[0.3em] placeholder:tracking-[0.3em] focus-visible:ring-[var(--brand-accent)]/40"
                />
              </div>

              {wallet ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] px-3.5 py-2.5">
                  <span className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
                    <Wallet className="h-3.5 w-3.5 text-[var(--text-faint)]" aria-hidden />
                    Wallet
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[13px] text-[var(--text)]">
                    <Check className="h-3.5 w-3.5 text-[var(--green)]" aria-hidden />
                    {shortAddress(wallet)}
                  </span>
                </div>
              ) : null}

              {error ? (
                <p role="alert" className="text-[13px] font-medium text-rose-400">
                  {error}
                </p>
              ) : null}

              <Button
                type="button"
                size="lg"
                className="group h-12 w-full rounded-xl text-[15px]"
                disabled={pending || switching}
                onClick={() => {
                  if (!onAppChain) {
                    void switchToAppChain().catch(() => undefined);
                    return;
                  }
                  void redeem();
                }}
              >
                {pending ? (
                  'Redeeming…'
                ) : switching ? (
                  'Switching network…'
                ) : !onAppChain ? (
                  `Switch to ${configuredChainLabel()}`
                ) : (
                  <>
                    Unlock beta
                    <ArrowRight
                      className="ml-2 h-4 w-4 transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </>
                )}
              </Button>
            </>
          )}
        </div>

        {/* Waitlist / request access */}
        <div className="mt-7 border-t border-[var(--line)] pt-5">
          <p className="text-[13px] text-[var(--text-muted)]">
            No invite code yet? We onboard in small batches.
          </p>
          <a
            href={REQUEST_ACCESS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="group mt-2 inline-flex items-center gap-1.5 text-[14px] font-medium text-[var(--text)] underline-offset-4 transition-colors hover:text-[var(--brand)]"
          >
            Request access
            <ArrowRight
              className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
              aria-hidden
            />
          </a>
        </div>
      </div>
    </main>
  );
}
