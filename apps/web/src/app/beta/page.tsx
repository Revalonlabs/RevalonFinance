'use client';

import { useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { getClient } from '@/lib/api';
import { setBetaAccessToken } from '@/lib/beta-access';
import { Invites } from '@revalon/sdk';
import { useAccount } from 'wagmi';

export default function BetaAccessPage() {
  const { login, authenticated, ready } = usePrivy();
  const { address } = useAccount();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function redeem() {
    setError(null);
    if (!address) {
      setError('Connect a wallet before redeeming your invite.');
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
        walletAddress: address,
      });
      setBetaAccessToken(res.betaAccessToken);
      router.replace('/portfolio');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not redeem invite.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-lg flex-col justify-center gap-6 px-6 py-16">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-[#F43F5E]">
          Private beta
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-[var(--text)]">
          Enter your invite
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
          Revalon is in a closed beta on Polygon Amoy. You need an invite code and a connected
          wallet. On-chain borrowing is only possible after your wallet is allowlisted.
        </p>
      </div>

      {!ready ? (
        <p className="text-sm text-[var(--text-muted)]">Loading wallet…</p>
      ) : !authenticated ? (
        <Button type="button" className="w-full" onClick={() => login()}>
          Connect wallet
        </Button>
      ) : (
        <>
          <label className="block text-sm text-[var(--text-muted)]">
            Invite code
            <input
              className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 font-mono text-lg tracking-widest text-[var(--text)] outline-none focus:border-[#F43F5E]"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="REVALON8"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          {address ? (
            <p className="font-mono text-xs text-[var(--text-muted)]">Wallet: {address}</p>
          ) : null}
          {error ? <p className="text-sm text-red-400">{error}</p> : null}
          <Button type="button" className="w-full" disabled={pending} onClick={() => void redeem()}>
            {pending ? 'Redeeming…' : 'Unlock beta'}
          </Button>
        </>
      )}

      <p className="text-center text-xs text-[var(--text-muted)]">
        No code? Join the waitlist — we onboard in small batches.
      </p>
    </main>
  );
}
