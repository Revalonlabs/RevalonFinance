'use client';
import { useEffect, useRef } from 'react';
import { usePrivy, useWallets, useActiveWallet } from '@privy-io/react-auth';
import { writeCachedWalletAddress } from '@/lib/wallet-cache';

/**
 * Canonical EVM address for the logged-in **Privy user** (portfolio, loans, etc.).
 *
 * 1. Prefer `user.wallet` when that address is in Privy’s **connected** wallet list —
 *    this is Privy’s default wallet for the user (embedded for email/social, or the
 *    wallet used for wallet login) and avoids MetaMask “winning” in normal Chrome.
 * 2. Else Privy active wallet, then first connected Ethereum wallet.
 */
export function useWalletAddress(): string | undefined {
  const { authenticated, ready, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { wallet: active } = useActiveWallet();
  const prevAuthenticated = useRef(authenticated);

  let address: string | undefined;
  if (!authenticated || !ready || !walletsReady) {
    address = undefined;
  } else {
    const primary = user?.wallet?.address?.toLowerCase();
    if (primary) {
      const linked = wallets.some(
        (w) => w.type === 'ethereum' && w.address.toLowerCase() === primary,
      );
      if (linked) address = primary;
    }
    if (!address && active && active.type === 'ethereum') {
      address = active.address.toLowerCase();
    }
    if (!address) {
      address = wallets.find((w) => w.type === 'ethereum')?.address?.toLowerCase();
    }
  }

  useEffect(() => {
    if (address) writeCachedWalletAddress(address);
  }, [address]);

  useEffect(() => {
    if (prevAuthenticated.current && !authenticated) {
      writeCachedWalletAddress(undefined);
    }
    prevAuthenticated.current = authenticated;
  }, [authenticated]);

  return address;
}

/**
 * Every EVM address the logged-in Privy user currently has connected/linked —
 * the embedded wallet AND any external wallet (MetaMask, Backpack, Rabby, …).
 *
 * Use this for allowlist checks (e.g. the /admin guard) where the relevant
 * wallet may not be the primary one returned by useWalletAddress().
 */
export function useWalletAddresses(): string[] {
  const { authenticated, ready, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();

  if (!authenticated || !ready || !walletsReady) return [];

  const out: string[] = [];
  const push = (addr?: string) => {
    if (!addr) return;
    const lower = addr.toLowerCase();
    if (!out.includes(lower)) out.push(lower);
  };

  push(user?.wallet?.address);
  for (const w of wallets) {
    if (w.type === 'ethereum') push(w.address);
  }
  return out;
}
