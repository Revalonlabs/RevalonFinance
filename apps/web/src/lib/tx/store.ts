'use client';

/**
 * TxStore — global transaction state machine.
 *
 * Zustand + idb-keyval persistence. Survives full page refreshes (IndexedDB,
 * not localStorage). Every mutation in the app should route through this
 * store, so the TxDrawer becomes a single source of truth for "what's in
 * flight". When a user refreshes mid-signing, their pending tx reappears in
 * the drawer with the correct status.
 *
 * Spec reference: §5 TxManager.
 */

import { del, get, set } from 'idb-keyval';
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';

import type { AtomicAmount } from '@revalon/types';

// ── Action discriminator ─────────────────────────────────────────────
export type TxAction =
  | {
      kind: 'approve_erc20';
      asset: `0x${string}`;
      spender: `0x${string}`;
      amount: AtomicAmount;
      label?: string;
    }
  | {
      kind: 'approve_erc1155';
      asset: `0x${string}`;
      operator: `0x${string}`;
      label?: string;
    }
  | {
      kind: 'open_loan';
      quoteId: string;
      principalAtomic: AtomicAmount;
      borrower: string;
    }
  | {
      kind: 'repay_loan';
      loanId: string;
      borrower: string;
      outstandingDebtAtomic: AtomicAmount;
    }
  | {
      kind: 'deposit_pool';
      amountAtomic: AtomicAmount;
      lender: string;
    }
  | {
      kind: 'withdraw_pool';
      rlUsdcAtomic: AtomicAmount;
      lender: string;
    }
  | {
      kind: 'claim_faucet';
      asset: 'usdc' | 'ctf';
      claimant: string;
    };

export type TxKind = TxAction['kind'];

export type TxStatus =
  | 'awaiting_signature'
  | 'submitted'
  | 'mined'
  | 'confirmed'
  | 'failed'
  | 'reorged';

export interface TxError {
  code: string;
  message: string;
  /** True if the user explicitly rejected in the wallet — different from a chain revert. */
  userRejected?: boolean;
}

export interface TxGas {
  maxFeePerGas: string; // bigint → string for serialisation
  maxPriorityFeePerGas: string;
}

export interface Tx {
  id: string;
  action: TxAction;
  status: TxStatus;
  /** Multi-step actions (approve + open_loan) put each hash here in order. */
  hashes: `0x${string}`[];
  /** Most recently confirmed block — populated on `mined`. */
  blockNumber?: number;
  error?: TxError;
  gasEstimate?: TxGas;
  /** Free-form step label, e.g. "Approving USDC", "Repaying" — drives the drawer copy. */
  stepLabel?: string;
  createdAt: number;
  updatedAt: number;
  /** Soft-deleted from the drawer (kept in store for diagnostics). */
  dismissedAt?: number;
}

interface TxStore {
  txs: Record<string, Tx>;
  /** Last 24h confirmed/failed tx ids — used to render the "recent" section. */
  history: string[];

  create: (action: TxAction, label?: string) => string;
  update: (id: string, patch: Partial<Tx>) => void;
  appendHash: (id: string, hash: `0x${string}`) => void;
  setStatus: (id: string, status: TxStatus, patch?: Partial<Tx>) => void;
  fail: (id: string, error: TxError) => void;
  dismiss: (id: string) => void;
  clearDismissed: () => void;
  reset: () => void;
}

/**
 * idb-keyval-backed storage adapter for zustand persist. The middleware
 * expects sync getItem/setItem but idb-keyval is async — zustand's
 * `createJSONStorage` supports async storages natively.
 */
const idbStorage: StateStorage = {
  getItem: async (name) => {
    try {
      return ((await get(name)) as string | undefined) ?? null;
    } catch {
      return null;
    }
  },
  setItem: async (name, value) => {
    try {
      await set(name, value);
    } catch {
      /* swallow — drawer state is best-effort */
    }
  },
  removeItem: async (name) => {
    try {
      await del(name);
    } catch {
      /* ignore */
    }
  },
};

const HISTORY_CAP = 50;
const HISTORY_TTL_MS = 24 * 60 * 60 * 1000;

export const useTxStore = create<TxStore>()(
  persist(
    (setState) => ({
      txs: {},
      history: [],

      create: (action, label) => {
        const id =
          typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `tx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        const now = Date.now();
        const tx: Tx = {
          id,
          action,
          status: 'awaiting_signature',
          hashes: [],
          stepLabel: label,
          createdAt: now,
          updatedAt: now,
        };
        setState((s) => ({ txs: { ...s.txs, [id]: tx } }));
        return id;
      },

      update: (id, patch) =>
        setState((s) => {
          const cur = s.txs[id];
          if (!cur) return s;
          return {
            txs: { ...s.txs, [id]: { ...cur, ...patch, updatedAt: Date.now() } },
          };
        }),

      appendHash: (id, hash) =>
        setState((s) => {
          const cur = s.txs[id];
          if (!cur) return s;
          if (cur.hashes.includes(hash)) return s;
          return {
            txs: {
              ...s.txs,
              [id]: { ...cur, hashes: [...cur.hashes, hash], updatedAt: Date.now() },
            },
          };
        }),

      setStatus: (id, status, patch) =>
        setState((s) => {
          const cur = s.txs[id];
          if (!cur) return s;
          const next: Tx = { ...cur, ...patch, status, updatedAt: Date.now() };
          // Push terminal txs into history for the "Recent" section.
          const terminal = status === 'confirmed' || status === 'failed' || status === 'reorged';
          let history = s.history;
          if (terminal && !history.includes(id)) {
            history = [id, ...history].slice(0, HISTORY_CAP);
          }
          return { txs: { ...s.txs, [id]: next }, history };
        }),

      fail: (id, error) =>
        setState((s) => {
          const cur = s.txs[id];
          if (!cur) return s;
          const next: Tx = {
            ...cur,
            status: 'failed',
            error,
            updatedAt: Date.now(),
          };
          const history = s.history.includes(id) ? s.history : [id, ...s.history].slice(0, HISTORY_CAP);
          return { txs: { ...s.txs, [id]: next }, history };
        }),

      dismiss: (id) =>
        setState((s) => {
          const cur = s.txs[id];
          if (!cur) return s;
          return {
            txs: { ...s.txs, [id]: { ...cur, dismissedAt: Date.now() } },
          };
        }),

      clearDismissed: () =>
        setState((s) => {
          const cutoff = Date.now() - HISTORY_TTL_MS;
          const txs: Record<string, Tx> = {};
          for (const [id, tx] of Object.entries(s.txs)) {
            if (tx.dismissedAt && tx.dismissedAt < cutoff) continue;
            // Drop very-old terminal txs even if not explicitly dismissed.
            if (
              (tx.status === 'confirmed' || tx.status === 'failed') &&
              tx.updatedAt < cutoff
            )
              continue;
            txs[id] = tx;
          }
          const history = s.history.filter((id) => !!txs[id]);
          return { txs, history };
        }),

      reset: () => setState(() => ({ txs: {}, history: [] })),
    }),
    {
      name: 'revalon-txs-v1',
      storage: createJSONStorage(() => idbStorage),
      // Only persist the canonical state; derived selectors recompute on load.
      partialize: (s) => ({ txs: s.txs, history: s.history }),
      version: 1,
    },
  ),
);

// ── Pure selectors — colocated to keep imports terse ──────────────────

export type TxSelector<T> = (state: TxStore) => T;

export const selectAllTxs: TxSelector<Tx[]> = (s) =>
  Object.values(s.txs).sort((a, b) => b.updatedAt - a.updatedAt);

export const selectPendingTxs: TxSelector<Tx[]> = (s) =>
  selectAllTxs(s).filter(
    (t) =>
      !t.dismissedAt &&
      (t.status === 'awaiting_signature' || t.status === 'submitted' || t.status === 'mined'),
  );

export const selectRecentTxs: TxSelector<Tx[]> = (s) =>
  selectAllTxs(s)
    .filter((t) => !t.dismissedAt)
    .slice(0, 8);

export const selectByKind = (kind: TxKind): TxSelector<Tx[]> => (s) =>
  selectAllTxs(s).filter((t) => t.action.kind === kind);
