import type { AtomicAmount } from './money';

export interface KalshiPosition {
  ticker: string;
  marketTitle: string;
  yesContracts: string;
  noContracts: string;
  /** min(yesContracts, noContracts) × $1 — Kalshi binary settles to $1. */
  floorPairsAtomic: AtomicAmount;
  residualAtomic: AtomicAmount;
  residualSide: 'YES' | 'NO' | 'NONE';
  /** Last trade price 0..1 (cents), encoded as basis points (0..10000). */
  lastPriceBps: number;
  expiresAtUnix?: number;
  status: 'open' | 'settled' | 'cancelled';
}

export interface KalshiHealthStatus {
  address: string;
  apiKeyOk: boolean;
  lastPolledAt: number;
  positionsValueAtomic: AtomicAmount;
  baselineValueAtomic: AtomicAmount;
  drawdownBps: number;
  marginCallActive: boolean;
  marginCallExpiresAt?: number;
  positions: KalshiPosition[];
}

export interface KalshiSnapshotRequest {
  address: string;
  apiKeyId: string;
}
