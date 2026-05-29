'use client';

import { useCallback, useMemo } from 'react';
import { useWallets, type ConnectedWallet } from '@privy-io/react-auth';
import { useSetActiveWallet } from '@privy-io/wagmi';
import { getAccount } from 'wagmi/actions';
import { useAccount } from 'wagmi';

import { wagmiConfig } from '@/lib/wagmi';

/**
 * useEnsureSigner — guards every chain write that has an on-chain
 * `msg.sender == X` guard (RelayLoanManager.openLoan guard #4 and
 * repayFullAndClose's `LM: !borrower` require) AND guarantees the tx is signed
 * by the *intended* wallet.
 *
 * THE BUG THIS FIXES: when a user signs in with email/social, Privy creates an
 * embedded wallet (the "primary" wallet the UI shows). But if the browser also
 * has an injected wallet (MetaMask) it auto-connects as a wagmi connector — and
 * wagmi's `useWriteContract` signs with whatever connector is *wagmi-active*,
 * not with Privy's session wallet. The old code called `setActiveWallet` from
 * `@privy-io/react-auth`, which only moves Privy's session pointer and does NOT
 * switch the wagmi connector. Result: a faucet/borrow tx the user expected to
 * sign with their embedded wallet got signed (and funds minted) with MetaMask.
 *
 * The fix: use `useSetActiveWallet()` from `@privy-io/wagmi`, which actually
 * re-points the wagmi connection at the chosen Privy wallet and resolves once
 * the connector ref is flushed — so the next `useWriteContract` signs with it.
 * We read the live active account from wagmi's `useAccount()` for the same
 * reason (it reflects the connector that will actually sign).
 *
 * The hook does NOT auto-switch on render (that would yank focus mid-flow).
 * Callers explicitly invoke `ensure()`/`resolve()` immediately before signing.
 *
 * The hook tolerates checksummed / lowercased / `0x` prefixed inputs.
 */
export interface UseEnsureSignerResult {
  /** Wallet currently active in wagmi (may be undefined while Privy hydrates). */
  active?: ConnectedWallet;
  /** All wallets Privy knows for this user (injected + embedded + smart). */
  available: ConnectedWallet[];
  /** True iff the wagmi-active address already matches `target` (case-insensitive). */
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
  const { setActiveWallet } = useSetActiveWallet();
  const { address: activeAddress } = useAccount();

  const target = (targetAddress ?? '').trim().toLowerCase();

  const available = useMemo(
    () => wallets.filter((w) => w.type === 'ethereum' && !!w.address),
    [wallets],
  );

  // The wallet that wagmi will actually sign with — derived from the live
  // wagmi connection, NOT Privy's session pointer.
  const active = useMemo<ConnectedWallet | undefined>(() => {
    if (!activeAddress) return undefined;
    const lower = activeAddress.toLowerCase();
    return available.find((w) => w.address.toLowerCase() === lower);
  }, [activeAddress, available]);

  const matches = !!target && !!activeAddress && activeAddress.toLowerCase() === target;

  const resolve = useCallback(
    async (addr: string): Promise<ConnectedWallet> => {
      const wanted = (addr ?? '').trim().toLowerCase();
      if (!wanted) {
        throw new Error('useEnsureSigner.resolve: address is empty');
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

      // Already the wagmi-active account → nothing to switch.
      if (activeAddress && activeAddress.toLowerCase() === wanted) {
        return match;
      }

      // CRITICAL: switch the *wagmi* connector (not just Privy's session
      // wallet) so the next useWriteContract signs with `match` rather than
      // whatever injected wallet (e.g. MetaMask) is wagmi-active.
      await setActiveWallet(match);
      // Mobile embedded wallets can lag updating the wagmi account ref after
      // setActiveWallet resolves — poll briefly so openLoan does not revert
      // with WrongBorrower() when msg.sender !== quote.borrower.
      for (let i = 0; i < 30; i++) {
        const current = getAccount(wagmiConfig)?.address?.toLowerCase();
        if (current === wanted) return match;
        await new Promise((r) => setTimeout(r, 50));
      }
      return match;
    },
    [available, activeAddress, setActiveWallet],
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
