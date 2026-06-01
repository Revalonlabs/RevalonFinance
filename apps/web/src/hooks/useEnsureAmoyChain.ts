'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useWallets } from '@privy-io/react-auth';
import { useAccount, useChainId } from 'wagmi';

import { DEFAULT_CHAIN_ID } from '@/lib/chains';
import { ensureAppChain, wrongNetworkMessage } from '@/lib/ensure-chain';

export interface UseEnsureAmoyChainResult {
  /** True when wagmi reports the configured app chain. */
  onAppChain: boolean;
  /** True while auto-switch or manual switch is in flight. */
  switching: boolean;
  /** Set when the user declined or the wallet cannot switch (e.g. Rainbow mobile + testnet). */
  error?: string;
  /** Prompt the wallet to switch / add Amoy. */
  switchToAppChain: () => Promise<void>;
  message: string;
}

/**
 * Keeps external wallets (MetaMask, Rabby, …) on the app's configured chain.
 * Privy sets defaultChain on connect, but users can decline — we re-prompt here.
 */
export function useEnsureAmoyChain(enabled: boolean): UseEnsureAmoyChainResult {
  const { wallets, ready: walletsReady } = useWallets();
  const { address } = useAccount();
  const chainId = useChainId();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string>();
  const autoAttempted = useRef<string | null>(null);

  const onAppChain = !address || chainId === DEFAULT_CHAIN_ID;

  const activeWallet = wallets.find(
    (w) => w.type === 'ethereum' && !!address && w.address.toLowerCase() === address.toLowerCase(),
  );

  const switchToAppChain = useCallback(async () => {
    if (!activeWallet) {
      setError('Connect a wallet first, then switch network.');
      return;
    }
    setSwitching(true);
    setError(undefined);
    try {
      await ensureAppChain(activeWallet, DEFAULT_CHAIN_ID);
    } catch (err) {
      if (String(err).toLowerCase().includes('user rejected')) {
        setError('Network switch cancelled. Revalon requires Polygon Amoy testnet.');
      } else {
        setError(
          'This wallet may not support Polygon Amoy (some mobile wallets block testnets). Try email login for an in-app wallet, or use MetaMask desktop.',
        );
      }
      throw err;
    } finally {
      setSwitching(false);
    }
  }, [activeWallet]);

  // Auto-switch once per wallet session when user lands on wrong chain.
  useEffect(() => {
    if (!enabled || !walletsReady || !address || !activeWallet || onAppChain) return;
    const key = `${address.toLowerCase()}:${chainId}`;
    if (autoAttempted.current === key) return;
    autoAttempted.current = key;

    void switchToAppChain().catch(() => {
      /* error state set in switchToAppChain */
    });
  }, [enabled, walletsReady, address, activeWallet, chainId, onAppChain, switchToAppChain]);

  return {
    onAppChain,
    switching,
    error,
    switchToAppChain,
    message: wrongNetworkMessage(chainId),
  };
}
