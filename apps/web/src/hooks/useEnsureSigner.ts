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
   * Resolves the wallet that will sign for `target` and makes it active in
   * wagmi. Rejects if no linked wallet matches (caller should prompt the
   * user to link the right wallet in Privy).
   */
  ensure: () => Promise<ConnectedWallet>;
}

export function useEnsureSigner(targetAddress: string | undefined): UseEnsureSignerResult {
  const { wallets } = useWallets();
  const { wallet: active, setActiveWallet } = useActiveWallet();

  const target = (targetAddress ?? '').trim().toLowerCase();

  const available = useMemo(
    () => wallets.filter((w) => w.type === 'ethereum' && !!w.address),
    [wallets],
  );

  const matches = !!target && !!active && active.address?.toLowerCase() === target;

  const ensure = useCallback(async (): Promise<ConnectedWallet> => {
    if (!target) {
      throw new Error('useEnsureSigner: target address is empty');
    }
    if (active?.type === 'ethereum' && active.address.toLowerCase() === target) {
      return active;
    }
    const match = available.find((w) => w.address.toLowerCase() === target);
    if (!match) {
      const linked = available.map((w) => w.address).join(', ');
      throw new Error(
        `This action must be signed from ${shorten(target)}. ` +
          `That wallet isn't linked to your Privy account ` +
          (linked
            ? `(linked: ${linked}). Connect it in your wallet menu and retry.`
            : `(no wallets linked). Connect that wallet in your wallet menu and retry.`),
      );
    }
    await setActiveWallet(match);
    // wagmi can take a tick to flush its internal connector switch. Yield once
    // so the very next `useWriteContract` call observes the new connector.
    await new Promise((r) => setTimeout(r, 0));
    return match;
  }, [active, available, setActiveWallet, target]);

  return { active, available, matches, target, ensure };
}

function shorten(addr: string): string {
  if (addr.length < 10) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
