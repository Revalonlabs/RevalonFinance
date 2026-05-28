'use client';

import { useEffect } from 'react';
import { usePublicClient } from 'wagmi';
import { useShallow } from 'zustand/react/shallow';

import { selectPendingTxs, useTxStore } from '@/lib/tx/store';

/**
 * Polls chain receipts for txs stuck in `submitted` (e.g. after a slow RPC or
 * a tab backgrounded mid-wait). Updates the TxDrawer as soon as the tx mines.
 */
export function useTxReceiptRecovery() {
  const publicClient = usePublicClient();
  const pending = useTxStore(useShallow(selectPendingTxs));
  const setStatus = useTxStore((s) => s.setStatus);
  const fail = useTxStore((s) => s.fail);
  const dismiss = useTxStore((s) => s.dismiss);

  useEffect(() => {
    if (!publicClient) return;

    let cancelled = false;

    const poll = async () => {
      if (cancelled) return;

      const stuck = Object.values(useTxStore.getState().txs).filter(
        (t) => !t.dismissedAt && t.status === 'submitted' && t.hashes.length > 0,
      );
      if (stuck.length === 0) return;

      for (const tx of stuck) {
        const hash = tx.hashes[tx.hashes.length - 1]!;
        try {
          const receipt = await publicClient.getTransactionReceipt({ hash });
          if (cancelled || !receipt) continue;

          const current = useTxStore.getState().txs[tx.id];
          if (!current || current.status !== 'submitted') continue;

          if (receipt.status === 'success') {
            setStatus(tx.id, 'confirmed', { blockNumber: Number(receipt.blockNumber) });
            dismiss(tx.id);
          } else {
            fail(tx.id, {
              code: 'REVERTED',
              message: 'Transaction reverted on chain',
            });
          }
        } catch {
          /* still pending on chain */
        }
      }
    };

    void poll();
    const intervalId = window.setInterval(poll, 1_500);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [pending, publicClient, setStatus, fail, dismiss]);
}
