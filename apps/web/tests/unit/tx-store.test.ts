import { beforeEach, describe, expect, it } from 'vitest';

import { selectAllTxs, selectPendingTxs, selectRecentTxs, useTxStore } from '@/lib/tx/store';

describe('TxStore', () => {
  beforeEach(() => {
    useTxStore.getState().reset();
  });

  it('creates a tx in awaiting_signature state', () => {
    const id = useTxStore.getState().create({
      kind: 'repay_loan',
      loanId: '0xloan',
      borrower: '0xborrower',
      outstandingDebtAtomic: '101000000',
    });
    const tx = useTxStore.getState().txs[id];
    expect(tx).toBeDefined();
    expect(tx.status).toBe('awaiting_signature');
    expect(tx.hashes).toEqual([]);
    expect(tx.createdAt).toBeGreaterThan(0);
  });

  it('progresses through statuses on setStatus', () => {
    const id = useTxStore
      .getState()
      .create({ kind: 'deposit_pool', amountAtomic: '1000000', lender: '0xa' });
    useTxStore.getState().setStatus(id, 'submitted');
    expect(useTxStore.getState().txs[id].status).toBe('submitted');
    useTxStore.getState().setStatus(id, 'mined');
    useTxStore.getState().setStatus(id, 'confirmed');
    const t = useTxStore.getState().txs[id];
    expect(t.status).toBe('confirmed');
    // Terminal txs get pushed into history.
    expect(useTxStore.getState().history).toContain(id);
  });

  it('records hashes uniquely', () => {
    const id = useTxStore.getState().create({
      kind: 'open_loan',
      quoteId: 'q',
      principalAtomic: '1',
      borrower: '0xb',
    });
    useTxStore.getState().appendHash(id, '0xaaa');
    useTxStore.getState().appendHash(id, '0xbbb');
    useTxStore.getState().appendHash(id, '0xaaa'); // duplicate ignored
    expect(useTxStore.getState().txs[id].hashes).toEqual(['0xaaa', '0xbbb']);
  });

  it('fail() captures error + pushes into history', () => {
    const id = useTxStore.getState().create({
      kind: 'withdraw_pool',
      rlUsdcAtomic: '1',
      lender: '0xb',
    });
    useTxStore
      .getState()
      .fail(id, { code: 'USER_REJECTED', message: 'rejected', userRejected: true });
    const tx = useTxStore.getState().txs[id];
    expect(tx.status).toBe('failed');
    expect(tx.error?.userRejected).toBe(true);
    expect(useTxStore.getState().history).toContain(id);
  });

  describe('selectors', () => {
    it('selectPendingTxs returns only in-flight txs', () => {
      const a = useTxStore
        .getState()
        .create({ kind: 'deposit_pool', amountAtomic: '1', lender: '0xa' });
      const b = useTxStore
        .getState()
        .create({ kind: 'deposit_pool', amountAtomic: '2', lender: '0xa' });
      useTxStore.getState().setStatus(b, 'confirmed');
      const pending = selectPendingTxs(useTxStore.getState());
      expect(pending.map((t) => t.id)).toEqual([a]);
    });

    it('selectRecentTxs caps to 8 and excludes dismissed', () => {
      const ids: string[] = [];
      for (let i = 0; i < 10; i++) {
        const id = useTxStore.getState().create({
          kind: 'claim_faucet',
          asset: 'usdc',
          claimant: '0xa',
        });
        useTxStore.getState().setStatus(id, 'confirmed');
        ids.push(id);
      }
      useTxStore.getState().dismiss(ids[0]);
      const recent = selectRecentTxs(useTxStore.getState());
      expect(recent.length).toBeLessThanOrEqual(8);
      expect(recent.find((t) => t.id === ids[0])).toBeUndefined();
    });

    it('selectAllTxs sorts by updatedAt desc', async () => {
      const a = useTxStore
        .getState()
        .create({ kind: 'deposit_pool', amountAtomic: '1', lender: '0xa' });
      await new Promise((r) => setTimeout(r, 5));
      const b = useTxStore
        .getState()
        .create({ kind: 'deposit_pool', amountAtomic: '2', lender: '0xa' });
      const all = selectAllTxs(useTxStore.getState());
      expect(all[0].id).toBe(b); // most recent first
      expect(all[1].id).toBe(a);
    });
  });
});
