import type { Chain } from 'viem';
import { polygon as polygonBase, polygonAmoy as polygonAmoyBase } from 'wagmi/chains';

/**
 * The default RPC baked into `wagmi/chains` for Amoy (`rpc-amoy.polygon.technology`)
 * is rate-limited and frequently returns "HTTP request failed" during gas
 * estimation — which breaks client-side txs (e.g. faucet "mint test positions")
 * sent through the Privy embedded wallet. We override the chain rpcUrls with a
 * reliable, redundant set so BOTH Privy's estimation modal and wagmi's
 * read/write transports use healthy endpoints. An optional env override lets an
 * operator point at a dedicated node without exposing a backend key.
 */
function withRpcUrls(chain: Chain, urls: string[]): Chain {
  if (urls.length === 0) return chain;
  return {
    ...chain,
    rpcUrls: {
      ...chain.rpcUrls,
      default: { ...chain.rpcUrls.default, http: urls },
      public: { ...chain.rpcUrls.default, http: urls },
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
