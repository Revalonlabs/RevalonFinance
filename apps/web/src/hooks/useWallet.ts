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
