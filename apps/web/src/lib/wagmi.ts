'use client';
import { createConfig } from '@privy-io/wagmi';
import { fallback } from 'viem';
import { http } from 'wagmi';

import { polygon, polygonAmoy } from '@/lib/chains';

/**
 * Build a redundant transport from the chain's (overridden) rpcUrls so a single
 * flaky endpoint can't break txs — viem's fallback rotates to the next URL on
 * an HTTP error. Endpoints come from `@/lib/chains` (env override + public set).
 */
const toTransport = (urls: readonly string[]) =>
  fallback(urls.map((url) => http(url, { timeout: 15_000 })));

export const wagmiConfig = createConfig({
  chains: [polygonAmoy, polygon],
  transports: {
    [polygonAmoy.id]: toTransport(polygonAmoy.rpcUrls.default.http),
    [polygon.id]: toTransport(polygon.rpcUrls.default.http),
  },
});
