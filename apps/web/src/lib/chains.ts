import type { Chain } from 'viem';
import { polygon as polygonBase, polygonAmoy as polygonAmoyBase } from 'wagmi/chains';

/**
 * The default RPC baked into `wagmi/chains` for Amoy (`rpc-amoy.polygon.technology`)
 * is rate-limited and frequently returns "HTTP request failed" during gas
 * estimation. Worse, Privy embedded wallets default to their own hosted proxy
 * (`<chain>.rpc.privy.systems`), which fails on some mobile networks with
 * "Load failed" — breaking client-side txs (faucet "mint test positions",
 * borrow, repay) for social/email users.
 *
 * Privy's embedded-wallet RPC selection priority is:
 *   1. chain.rpcUrls.privyWalletOverride.http[0]   (highest — explicit opt-out)
 *   2. PrivyProvider rpcConfig.rpcUrls[chainId]
 *   3. chain.rpcUrls.privy.http[0]                 (the privy.systems proxy)
 *   4. chain.rpcUrls.public / default
 *
 * Because Privy injects `rpcUrls.privy` (#3), overriding only default/public
 * (#4) is NOT enough — Privy keeps using the failing proxy. We therefore set
 * `privyWalletOverride` (#1) too, which forces BOTH Privy's embedded wallet and
 * wagmi onto our reliable, redundant endpoint set. An optional env override
 * (NEXT_PUBLIC_RPC_URL_AMOY) lets an operator point at a dedicated node.
 */
function withRpcUrls(chain: Chain, urls: string[]): Chain {
  if (urls.length === 0) return chain;
  const httpUrls = { http: urls } as const;
  return {
    ...chain,
    rpcUrls: {
      ...chain.rpcUrls,
      default: { ...chain.rpcUrls.default, http: urls },
      public: { ...chain.rpcUrls.default, http: urls },
      // Force Privy's embedded wallet off `*.rpc.privy.systems`.
      privyWalletOverride: httpUrls,
    },
  };
}

const AMOY_RPC_URLS = [
  process.env.NEXT_PUBLIC_RPC_URL_AMOY,
  'https://polygon-amoy-bor-rpc.publicnode.com',
  'https://polygon-amoy.drpc.org',
  'https://rpc-amoy.polygon.technology',
].filter((url): url is string => Boolean(url));

const POLYGON_RPC_URLS = [
  process.env.NEXT_PUBLIC_RPC_URL_POLYGON,
  'https://polygon-bor-rpc.publicnode.com',
  'https://polygon-rpc.com',
].filter((url): url is string => Boolean(url));

export const polygonAmoy = withRpcUrls(polygonAmoyBase, AMOY_RPC_URLS);
export const polygon = withRpcUrls(polygonBase, POLYGON_RPC_URLS);

export const SUPPORTED_CHAINS = [polygonAmoy, polygon] as const;

export const DEFAULT_CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID || 80002);
export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID || 'cmnxblkbv024a0djjorqeybul';
export const WC_PROJECT_ID = process.env.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID || '';
