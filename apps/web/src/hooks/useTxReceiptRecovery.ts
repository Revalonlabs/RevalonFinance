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

  useEffect(() => {
    if (!publicClient) return;

    const stuck = pending.filter((t) => t.status === 'submitted' && t.hashes.length > 0);
    if (stuck.length === 0) return;

    let cancelled = false;

    void (async () => {
      for (const tx of stuck) {
        const hash = tx.hashes[tx.hashes.length - 1]!;
        try {
          const receipt = await publicClient.getTransactionReceipt({ hash });
          if (cancelled || !receipt) continue;
          if (receipt.status === 'success') {
            setStatus(tx.id, 'confirmed', { blockNumber: Number(receipt.blockNumber) });
            window.setTimeout(() => {
              useTxStore.getState().dismiss(tx.id);
            }, 4_000);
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
    })();

    return () => {
      cancelled = true;
    };
  }, [pending, publicClient, setStatus, fail]);
}
