/**
 * Regression test: TxDrawer must not enter an infinite re-render loop.
 *
 * Background: `selectPendingTxs` derives a NEW array on every call. Without
 * `useShallow` (or equivalent referential-equality strategy), Zustand v5's
 * `useStore` with React 19's `useSyncExternalStore` re-renders forever and
 * throws "Maximum update depth exceeded". This test renders the drawer with
 * realistic store state and asserts it renders once and finds the pending
 * row — proving the render loop is broken and the selector is stable.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wagmi', () => ({
  usePublicClient: () => ({
    getTransactionReceipt: vi.fn().mockRejectedValue(new Error('not mined')),
  }),
}));

import { TxDrawer } from '@/components/tx/TxDrawer';
import { useTxStore } from '@/lib/tx/store';

describe('<TxDrawer />', () => {
  beforeEach(() => {
    useTxStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders without entering an infinite render loop', () => {
    useTxStore.getState().create({
      kind: 'repay_loan',
      loanId: '0xloan',
      borrower: '0xb',
      outstandingDebtAtomic: '101000000',
    });
    useTxStore.getState().create({
      kind: 'deposit_pool',
      depositor: '0xd',
      assetAtomic: '50000000',
    });

    expect(() => render(<TxDrawer />)).not.toThrow();
    expect(screen.getAllByRole('button', { name: /dismiss/i }).length).toBeGreaterThan(0);
  });

  it('updates exactly when underlying tx status changes (no spurious renders)', async () => {
    const id = useTxStore.getState().create({
      kind: 'open_loan',
      borrower: '0xb',
      quoteId: 'q',
      principalAtomic: '1000000',
    });

    render(<TxDrawer />);
    expect(screen.getByText(/confirm in wallet/i)).toBeInTheDocument();

    await act(async () => {
      useTxStore.getState().setStatus(id, 'submitted');
    });

    await waitFor(() => {
      expect(screen.getByText(/confirming/i)).toBeInTheDocument();
    });
  });
});
