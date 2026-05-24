/**
 * Revalon Faucet — shared types between the Go backend and the Next.js
 * frontend. All amount fields use AtomicAmount (string) per the project
 * money rule. POL balance is a wei string for the same reason.
 */

import type { AtomicAmount } from './money';

export interface FaucetMarket {
  /** 0x-prefixed bytes32 condition id (matches MockCTF.tid input). */
  conditionId: string;
  title: string;
  /** Decimal-string ERC-1155 token id for the YES outcome. */
  yesTokenId: string;
  /** Decimal-string ERC-1155 token id for the NO outcome. */
  noTokenId: string;
  /** Atomic amount of YES tokens minted per per-market claim. */
  yesAtomic: AtomicAmount;
  /** Atomic amount of NO tokens minted per per-market claim. */
  noAtomic: AtomicAmount;
}

/**
 * Public response of GET /api/v1/faucet/markets — used by the faucet page
 * to render per-market claim cards before the user signs in.
 */
export interface FaucetMarketsResponse {
  markets: FaucetMarket[];
  cooldownSeconds: number;
  pusdAddress: string;
  usdcAddress: string;
}

/**
 * Public response of GET /api/v1/faucet/status/:address. Includes balances
 * + cooldown info so the page can render the right CTA without an extra RPC.
 */
export interface FaucetStatus {
  address: string;
  cooldownUntil: number; // unix seconds, 0 if not on cooldown
  cooldownSeconds: number; // remaining seconds, 0 if not on cooldown
  lastClaimTs: number; // unix seconds, 0 if never claimed
  balancePolWei: string;
  balancePusdAtomic: AtomicAmount;
  balanceUsdcAtomic: AtomicAmount;
  markets: FaucetMarket[];
  enabled: boolean;
  gasCovered: boolean;
}

/**
 * POST /api/v1/faucet/claim response. Tx hashes are returned so the frontend
 * can deep-link to Polygonscan in the success state.
 */
export interface FaucetClaimReceipt {
  address: string;
  txHashes: string[];
  pusdAtomic: AtomicAmount;
  usdcAtomic: AtomicAmount;
  polWei: string;
  /** True when a native POL transfer was broadcast this claim. */
  polDripped: boolean;
  /**
   * When polDripped is false: already_sufficient | deployer_low | disabled | send_failed | empty
   */
  polSkipReason?: string;
  marketsCount: number;
  claimedAt: number;
  nextClaimAt: number;
}
