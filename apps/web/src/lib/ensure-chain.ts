import type { ConnectedWallet } from '@privy-io/react-auth';

import { DEFAULT_CHAIN_ID, polygonAmoy } from '@/lib/chains';
import { configuredChainLabel } from '@/lib/network';

/** Hex chain id for wallet_switchEthereumChain / wallet_addEthereumChain. */
export function chainIdHex(chainId: number): `0x${string}` {
  return `0x${chainId.toString(16)}` as `0x${string}`;
}

function rpcProxyUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/api/v1/rpc`;
  }
  const site = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '');
  return site ? `${site}/api/v1/rpc` : 'http://127.0.0.1:3000/api/v1/rpc';
}

function addChainParams(chainId: number) {
  const chain = chainId === polygonAmoy.id ? polygonAmoy : null;
  if (!chain) {
    throw new Error(`ensureAppChain: unsupported chain ${chainId}`);
  }
  return {
    chainId: chainIdHex(chain.id),
    chainName: chain.name,
    nativeCurrency: chain.nativeCurrency,
    rpcUrls: [rpcProxyUrl()],
    blockExplorerUrls: chain.blockExplorers?.default?.url
      ? [chain.blockExplorers.default.url]
      : undefined,
  };
}

function isUserRejected(err: unknown): boolean {
  const m = String((err as { message?: string })?.message ?? err).toLowerCase();
  return (
    m.includes('user rejected') || m.includes('user denied') || m.includes('rejected the request')
  );
}

function needsAddChain(err: unknown): boolean {
  const code = (err as { code?: number })?.code;
  if (code === 4902) return true;
  const m = String((err as { message?: string })?.message ?? err).toLowerCase();
  return m.includes('unrecognized chain') || m.includes('chain not added');
}

/**
 * Switch a Privy-connected wallet to the app's configured chain.
 * Falls back to wallet_addEthereumChain when Amoy isn't in the wallet yet.
 */
export async function ensureAppChain(
  wallet: ConnectedWallet,
  chainId = DEFAULT_CHAIN_ID,
): Promise<void> {
  if (typeof wallet.switchChain !== 'function') {
    return;
  }

  try {
    const provider = await wallet.getEthereumProvider();
    const current = (await provider.request({ method: 'eth_chainId' })) as string;
    if (parseInt(current, 16) === chainId) {
      return;
    }
  } catch {
    // Best-effort read — proceed to switchChain below.
  }

  try {
    await wallet.switchChain(chainId);
    return;
  } catch (err) {
    if (isUserRejected(err)) throw err;
    if (!needsAddChain(err)) throw err;
  }

  const provider = await wallet.getEthereumProvider();
  await provider.request({
    method: 'wallet_addEthereumChain',
    params: [addChainParams(chainId)],
  });
  await wallet.switchChain(chainId);
}

export function wrongNetworkMessage(currentChainId?: number): string {
  const want = configuredChainLabel();
  if (currentChainId == null) {
    return `Switch your wallet to ${want} to use Revalon.`;
  }
  return `Your wallet is on chain ${currentChainId}. Switch to ${want} to continue.`;
}
