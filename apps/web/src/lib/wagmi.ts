'use client';
import { createConfig } from '@privy-io/wagmi';
import { fallback } from 'viem';
import { http } from 'wagmi';

import { DEFAULT_CHAIN_ID, polygon, polygonAmoy } from '@/lib/chains';

/**
 * Build a redundant transport from the chain's (overridden) rpcUrls so a single
 * flaky endpoint can't break txs — viem's fallback rotates to the next URL on
 * an HTTP error. Endpoints come from `@/lib/chains` (env override + public set).
 */
const toTransport = (urls: readonly string[]) =>
  fallback(urls.map((url) => http(url, { timeout: 15_000 })));

const chains =
  DEFAULT_CHAIN_ID === 137 ? ([polygonAmoy, polygon] as const) : ([polygonAmoy] as const);

export const wagmiConfig = createConfig({
  chains,
  transports: {
    [polygonAmoy.id]: toTransport(polygonAmoy.rpcUrls.default.http),
    ...(DEFAULT_CHAIN_ID === 137
      ? { [polygon.id]: toTransport(polygon.rpcUrls.default.http) }
      : {}),
  },
});
