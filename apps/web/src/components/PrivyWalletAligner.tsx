'use client';

import { useEffect } from 'react';
import { usePrivy, useWallets } from '@privy-io/react-auth';
import { useSetActiveWallet } from '@privy-io/wagmi';
import { useAccount } from 'wagmi';

/**
 * Keeps the **wagmi-active** Ethereum wallet aligned with `user.wallet` (Privy’s
 * default / first-verified wallet for the logged-in user).
 *
 * In a normal Chrome profile, MetaMask stays injected and can become the active
 * connector even after email/Google login. Incognito has no extension, so this
 * mismatch does not appear there. We use `@privy-io/wagmi`'s setActiveWallet —
 * not Privy's session-only pointer — so reads and writes use the embedded wallet.
 */
export function PrivyWalletAligner() {
  const { authenticated, ready, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { setActiveWallet } = useSetActiveWallet();
  const { address: activeAddress } = useAccount();

  useEffect(() => {
    if (!authenticated || !ready || !walletsReady) return;
    const primary = user?.wallet?.address;
    if (!primary) return;

    const target = primary.toLowerCase();
    const targetWallet = wallets.find(
      (w) => w.type === 'ethereum' && w.address.toLowerCase() === target,
    );
    if (!targetWallet) return;

    if (activeAddress?.toLowerCase() === target) return;

    void setActiveWallet(targetWallet);
  }, [
    authenticated,
    ready,
    walletsReady,
    user?.id,
    user?.wallet?.address,
    wallets,
    activeAddress,
    setActiveWallet,
  ]);

  return null;
}
