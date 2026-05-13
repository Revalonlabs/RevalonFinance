'use client';
import { usePrivy, useWallets, useActiveWallet } from '@privy-io/react-auth';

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

  if (!authenticated || !ready || !walletsReady) return undefined;

  const primary = user?.wallet?.address?.toLowerCase();
  if (primary) {
    const linked = wallets.some(
      (w) => w.type === 'ethereum' && w.address.toLowerCase() === primary,
    );
    if (linked) return primary;
  }

  if (active && active.type === 'ethereum') {
    return active.address.toLowerCase();
  }

  return wallets.find((w) => w.type === 'ethereum')?.address?.toLowerCase();
}
