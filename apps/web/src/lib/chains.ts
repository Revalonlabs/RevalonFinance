import type { Chain } from 'viem';
import { polygon as polygonBase, polygonAmoy as polygonAmoyBase } from 'wagmi/chains';

/**
 * SECURITY: the browser must NEVER talk to a third-party RPC directly. Doing so
 * either ships the Alchemy key in the client bundle or lets anyone abuse our
 * node from the UI. Instead every chain call — wagmi reads AND the Privy
 * embedded wallet's gas/nonce/balance/broadcast calls — is routed at our own
 * origin (`/api/v1/rpc`), which the Go API proxies to the server-side upstream
 * with the key kept on the server. See services/api/internal/rpcproxy.
 *
 * Privy's embedded-wallet RPC selection priority is:
 *   1. chain.rpcUrls.privyWalletOverride.http[0]   (highest — explicit opt-out)
 *   2. PrivyProvider rpcConfig.rpcUrls[chainId]
 *   3. chain.rpcUrls.privy.http[0]                 (the privy.systems proxy)
 *   4. chain.rpcUrls.public / default
 *
 * Because Privy injects `rpcUrls.privy` (#3), overriding only default/public
 * (#4) is NOT enough — Privy keeps using its own proxy. We therefore also set
 * `privyWalletOverride` (#1), forcing BOTH Privy's embedded wallet and wagmi
 * onto our same-origin proxy. No RPC URL is ever exposed to the client.
 */

/**
 * Resolve the same-origin proxy URL. viem's `http()` transport needs an
 * absolute URL, so we derive it from the current origin in the browser and fall
 * back to the configured site URL during SSR/build (where it is not used for
 * live chain traffic).
 */
function rpcProxyUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/api/v1/rpc`;
  }
  const site = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
  return site ? `${site}/api/v1/rpc` : 'http://127.0.0.1:3000/api/v1/rpc';
}

function withProxyRpc(chain: Chain): Chain {
  const url = rpcProxyUrl();
  const httpUrls = { http: [url] } as const;
  return {
    ...chain,
    rpcUrls: {
      ...chain.rpcUrls,
      default: { ...chain.rpcUrls.default, http: [url] },
      public: { ...chain.rpcUrls.default, http: [url] },
      // Force Privy's embedded wallet off `*.rpc.privy.systems` onto our proxy.
      privyWalletOverride: httpUrls,
    },
  };
}

export const polygonAmoy = withProxyRpc(polygonAmoyBase);
export const polygon = withProxyRpc(polygonBase);

export const SUPPORTED_CHAINS = [polygonAmoy, polygon] as const;

export const DEFAULT_CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID || 80002);
export const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID || 'cmnxblkbv024a0djjorqeybul';
export const WC_PROJECT_ID = process.env.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID || '';
