'use client';

import { useMemo } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import { getPrivyWeb2DisplayHint } from '@/lib/privy-web2-display';
import { useWalletAddress } from '@/hooks/useWallet';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';
import { useUserProfile } from '@/hooks/useUserProfile';

export function shortWalletLabel(address: string): string {
  const a = address.toLowerCase();
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

/**
 * Resolved greeting / account chip label: saved profile name → Privy OAuth
 * hint → shortened wallet.
 */
export function useAccountDisplayLabel(): { primary: string; isMonospace: boolean } {
  const { user, authenticated } = usePrivy();
  const wallet = useWalletAddress();
  const hasToken = useHasUsableAccessToken();
  const profile = useUserProfile();

  return useMemo(() => {
    const awaitingFirstProfile =
      authenticated && hasToken && profile.fetchStatus === 'fetching' && profile.data === undefined;
    if (awaitingFirstProfile) {
      if (wallet) return { primary: shortWalletLabel(wallet), isMonospace: true };
      return { primary: '…', isMonospace: false };
    }

    if (hasToken && profile.data) {
      const saved = profile.data.displayName?.trim();
      if (saved) return { primary: saved, isMonospace: false };
    }
    const hint = user ? getPrivyWeb2DisplayHint(user) : null;
    if (hint) return { primary: hint, isMonospace: false };
    if (wallet) return { primary: shortWalletLabel(wallet), isMonospace: true };
    return { primary: 'Account', isMonospace: false };
  }, [authenticated, hasToken, profile.data, profile.fetchStatus, user, wallet]);
}
