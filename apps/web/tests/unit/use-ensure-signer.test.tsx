import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

/**
 * Regression guard for the "opened with wallet A, currently signing with
 * wallet B" class of bug. Before this hook existed, wagmi would happily
 * dispatch repayFullAndClose / openLoan from whichever wallet the user
 * happened to have active in their Privy session, and the contract would
 * revert with `LM: !borrower`. The hook MUST:
 *
 *   1. Report matches=true when the active wallet equals the target.
 *   2. Switch the active wagmi connector to the target when it exists in
 *      the user's linked wallets but isn't currently active.
 *   3. Throw a precise error (without calling setActiveWallet) when the
 *      target isn't linked at all — the UI handles that by showing the
 *      "Connect 0x…" Privy modal trigger.
 *
 * The repay/open hooks call `resolve(borrowerAddress)` right before any
 * signing step, so this is the canonical regression test for the bug.
 */

const setActiveWallet = vi.fn();

const walletA = {
  type: 'ethereum',
  address: '0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAAAAA',
};
const walletB = {
  type: 'ethereum',
  address: '0xBBBBbbbbBBBBbbbbBBBBbbbbBBBBbbbbBBBBBBBB',
};
const solanaWallet = {
  type: 'solana',
  address: 'SoLaNaaddressShouldBeIgnoredByEvmHook',
};

let mockWallets: Array<typeof walletA> = [];
// The wallet wagmi will actually sign with — represented by its address, since
// the hook now reads the live wagmi account via `useAccount()` rather than
// Privy's session pointer.
let mockActiveAddress: string | undefined;

vi.mock('@privy-io/react-auth', () => ({
  useWallets: () => ({ wallets: mockWallets, ready: true }),
}));

// The wagmi-aware switcher: the ONLY thing that actually re-points the wagmi
// connection (and therefore what useWriteContract signs with).
vi.mock('@privy-io/wagmi', () => ({
  useSetActiveWallet: () => ({ setActiveWallet }),
}));

vi.mock('@/lib/wagmi', () => ({
  wagmiConfig: {},
}));

vi.mock('wagmi/actions', () => ({
  getAccount: () => ({ address: mockActiveAddress }),
}));

vi.mock('wagmi', () => ({
  useAccount: () => ({ address: mockActiveAddress }),
}));

import { useEnsureSigner } from '@/hooks/useEnsureSigner';

beforeEach(() => {
  setActiveWallet.mockReset();
  mockWallets = [];
  mockActiveAddress = undefined;
});

describe('useEnsureSigner — regression: wallet-A loan vs wallet-B active', () => {
  it('matches=true when active wallet equals target', () => {
    mockWallets = [walletA, walletB];
    mockActiveAddress = walletA.address;

    const { result } = renderHook(() => useEnsureSigner(walletA.address));

    expect(result.current.matches).toBe(true);
    expect(result.current.target).toBe(walletA.address.toLowerCase());
    expect(result.current.active?.address).toBe(walletA.address);
  });

  it('switches wagmi to the loan borrower when active is the wrong wallet but borrower is linked', async () => {
    // Repro: loan was opened with walletA, user later signed back in via
    // email and Privy made walletB active (auto-created embedded wallet
    // or a different injected connector took over).
    mockWallets = [walletA, walletB];
    mockActiveAddress = walletB.address;

    const { result } = renderHook(() => useEnsureSigner(walletA.address));

    expect(result.current.matches).toBe(false);

    await act(async () => {
      const resolved = await result.current.resolve(walletA.address);
      expect(resolved.address).toBe(walletA.address);
    });

    expect(setActiveWallet).toHaveBeenCalledTimes(1);
    expect(setActiveWallet).toHaveBeenCalledWith(
      expect.objectContaining({ address: walletA.address }),
    );
  });

  it('throws a precise error WITHOUT calling setActiveWallet when borrower is not linked', async () => {
    // Repro: user opened the loan with MetaMask, then completely
    // disconnected the extension and only has an embedded wallet in this
    // session. The borrower is no longer in the wallets list at all.
    mockWallets = [walletB]; // walletA is missing
    mockActiveAddress = walletB.address;

    const { result } = renderHook(() => useEnsureSigner(walletA.address));

    await expect(
      act(async () => {
        await result.current.resolve(walletA.address);
      }),
    ).rejects.toThrow(/must be signed from 0xaaaa/i);

    expect(setActiveWallet).not.toHaveBeenCalled();
  });

  it('imperative resolve(addr) ignores the render-time target', async () => {
    // Critical for useOpenLoan: the hook may be rendered with `target`
    // = `user.wallet.address`, but the freshly signed quote attests a
    // different borrower. The mutation calls `resolve(quote.borrower)`
    // and that must work regardless of the render-time target.
    mockWallets = [walletA, walletB];
    mockActiveAddress = walletA.address;

    const { result } = renderHook(() => useEnsureSigner(walletA.address));

    await act(async () => {
      const resolved = await result.current.resolve(walletB.address);
      expect(resolved.address).toBe(walletB.address);
    });

    expect(setActiveWallet).toHaveBeenCalledWith(
      expect.objectContaining({ address: walletB.address }),
    );
  });

  it('drops the Solana wallet variant from active (EVM-only flow)', () => {
    mockWallets = [walletA];
    mockActiveAddress = solanaWallet.address;

    const { result } = renderHook(() => useEnsureSigner(walletA.address));

    // active resolves only from the EVM wallet list; a non-EVM active address
    // has no match, so `active` is undefined and matches=false.
    expect(result.current.active).toBeUndefined();
    expect(result.current.matches).toBe(false);
  });

  it('ensure() (the render-time variant) throws when target is empty', async () => {
    mockWallets = [walletA];
    mockActiveAddress = walletA.address;

    const { result } = renderHook(() => useEnsureSigner(undefined));

    await expect(
      act(async () => {
        await result.current.ensure();
      }),
    ).rejects.toThrow(/target address is empty/i);
  });

  it('resolve handles checksummed inputs case-insensitively', async () => {
    mockWallets = [walletA, walletB];
    mockActiveAddress = walletB.address;

    const { result } = renderHook(() => useEnsureSigner(undefined));

    await act(async () => {
      const resolved = await result.current.resolve(walletA.address.toUpperCase());
      expect(resolved.address.toLowerCase()).toBe(walletA.address.toLowerCase());
    });

    expect(setActiveWallet).toHaveBeenCalledTimes(1);
  });
});
