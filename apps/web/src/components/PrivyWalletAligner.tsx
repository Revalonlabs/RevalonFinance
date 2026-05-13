'use client';

import { useEffect } from 'react';
import { usePrivy, useWallets, useActiveWallet } from '@privy-io/react-auth';

/**
 * Keeps Privy’s **active** Ethereum wallet aligned with `user.wallet` (Privy’s
 * default / first-verified wallet for the logged-in user).
 *
 * In a normal Chrome profile, MetaMask stays injected and can become the active
 * connector even after email/Google login. Incognito has no extension, so this
 * mismatch does not appear there. Syncing here fixes portfolio + API address
 * drift at the source.
 */
export function PrivyWalletAligner() {
  const { authenticated, ready, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { wallet: active, setActiveWallet } = useActiveWallet();

  useEffect(() => {
    if (!authenticated || !ready || !walletsReady) return;
    const primary = user?.wallet?.address;
    if (!primary) return;

    const target = primary.toLowerCase();
    const targetWallet = wallets.find(
      (w) => w.type === 'ethereum' && w.address.toLowerCase() === target,
    );
    if (!targetWallet) return;

    if (active?.type === 'ethereum' && active.address.toLowerCase() === target) return;

    setActiveWallet(targetWallet);
  }, [
    authenticated,
    ready,
    walletsReady,
    user?.id,
    user?.wallet?.address,
    wallets,
    active,
    setActiveWallet,
  ]);

  return null;
}
