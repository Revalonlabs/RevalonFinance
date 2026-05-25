'use client';

import { useCallback, useMemo } from 'react';
import { useWallets, useActiveWallet, type ConnectedWallet } from '@privy-io/react-auth';

/**
 * useEnsureSigner — guards every chain write that has an on-chain
 * `msg.sender == X` guard (RelayLoanManager.openLoan guard #4 and
 * repayFullAndClose's `LM: !borrower` require).
 *
 * Privy + wagmi will happily sign with whichever wallet happens to be active
 * for the *session* (usually `user.wallet.address`, set by PrivyWalletAligner).
 * That works fine when the user has only one wallet — but it silently routes
 * the tx to the wrong wallet whenever:
 *
 *   • a user opened a loan with MetaMask, later signed back in with email and
 *     got an auto-created embedded wallet (now "primary"), then clicks Repay;
 *   • a user has both MetaMask and an embedded wallet linked and the loan
 *     was opened with the non-primary one;
 *   • a user has multiple injected wallets (MetaMask + Rabby) and the wrong
 *     one is "first" in `wallets`.
 *
 * The hook does NOT auto-switch on render (that would yank focus mid-flow).
 * Callers explicitly invoke `ensure()` immediately before signing, which
 * either resolves with the matching wallet (after switching wagmi to it) or
 * rejects with a precise, user-actionable error.
 *
 * The hook also tolerates checksummed / lowercased / `0x` prefixed inputs.
 */
export interface UseEnsureSignerResult {
  /** Wallet currently active in wagmi (may be undefined while Privy hydrates). */
  active?: ConnectedWallet;
  /** All wallets Privy knows for this user (injected + embedded + smart). */
  available: ConnectedWallet[];
  /** True iff `active.address` already matches `target` (case-insensitive). */
  matches: boolean;
  /** Lowercase target — useful for rendering. */
  target: string;
  /**
   * Resolves the render-time `target` and makes it active in wagmi. Rejects
   * if no linked wallet matches (caller should prompt the user to link the
   * right wallet in Privy).
   */
  ensure: () => Promise<ConnectedWallet>;
  /**
   * Imperative variant: resolves *any* address at submit time, ignoring the
   * render-time `target`. Use this inside mutation bodies where the true
   * required signer (e.g. `quote.borrower`) isn't known until the user
   * presses the CTA. This is what guards against "I bound the hook to wallet
   * A but the freshly-signed quote attests wallet B" race conditions.
   */
  resolve: (addr: string) => Promise<ConnectedWallet>;
}

export function useEnsureSigner(targetAddress: string | undefined): UseEnsureSignerResult {
  const { wallets } = useWallets();
  const { wallet: rawActive, setActiveWallet } = useActiveWallet();

  const target = (targetAddress ?? '').trim().toLowerCase();

  // Narrow `useActiveWallet().wallet` to the EVM variant. The Solana wallet
  // shape doesn't have `chainId` / `getEthereumProvider`, so we just drop it —
  // the repay/open flows are EVM-only.
  const active = useMemo<ConnectedWallet | undefined>(() => {
    if (!rawActive) return undefined;
    return rawActive.type === 'ethereum' ? (rawActive as ConnectedWallet) : undefined;
  }, [rawActive]);

  const available = useMemo(
    () => wallets.filter((w) => w.type === 'ethereum' && !!w.address),
    [wallets],
  );

  const matches = !!target && !!active && active.address.toLowerCase() === target;

  const resolve = useCallback(
    async (addr: string): Promise<ConnectedWallet> => {
      const wanted = (addr ?? '').trim().toLowerCase();
      if (!wanted) {
        throw new Error('useEnsureSigner.resolve: address is empty');
      }
      if (active && active.address.toLowerCase() === wanted) {
        return active;
      }
      const match = available.find((w) => w.address.toLowerCase() === wanted);
      if (!match) {
        const linked = available.map((w) => w.address).join(', ');
        throw new Error(
          `This action must be signed from ${shorten(wanted)}. ` +
            `That wallet isn't linked to your Privy account ` +
            (linked
              ? `(linked: ${linked}). Connect it via your wallet menu and retry.`
              : `(no wallets linked). Connect that wallet via your wallet menu and retry.`),
        );
      }
      setActiveWallet(match);
      // wagmi can take a tick to flush its internal connector switch. Yield
      // once so the very next `useWriteContract` call observes the new
      // connector. (Without this, the first tx after a switch occasionally
      // signs with the *previous* wallet because wagmi's connector ref is
      // updated in a microtask.)
      await new Promise((r) => setTimeout(r, 0));
      return match;
    },
    [active, available, setActiveWallet],
  );

  const ensure = useCallback(async (): Promise<ConnectedWallet> => {
    if (!target) {
      throw new Error('useEnsureSigner: target address is empty');
    }
    return resolve(target);
  }, [resolve, target]);

  return { active, available, matches, target, ensure, resolve };
}

function shorten(addr: string): string {
  if (addr.length < 10) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
