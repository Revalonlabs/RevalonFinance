'use client';
import { usePrivy, useWallets } from '@privy-io/react-auth';

export function useWalletAddress(): string | undefined {
  const { user, authenticated } = usePrivy();
  const { wallets } = useWallets();
  if (!authenticated) return undefined;
  return (
    user?.wallet?.address?.toLowerCase() ??
    wallets[0]?.address?.toLowerCase() ??
    user?.linkedAccounts?.find((a) => a.type === 'wallet')?.address?.toLowerCase()
  );
}
