import type { ConnectedWallet } from '@privy-io/react-auth';
import { encodeFunctionData, toHex, type Abi } from 'viem';

import type { TxStepArgs } from './useTxFlow';

/** Chains with Privy gas sponsorship enabled in the dashboard. Amoy testnet today. */
export const GAS_SPONSORED_CHAIN_IDS = new Set<number>([80002]);

const EMBEDDED_WALLET_CLIENT_TYPES = new Set(['privy', 'privy-v2']);

export function isPrivyEmbeddedWallet(wallet: ConnectedWallet): boolean {
  if (wallet.connectorType === 'embedded') return true;
  const clientType = wallet.walletClientType ?? '';
  return EMBEDDED_WALLET_CLIENT_TYPES.has(clientType);
}

export function isGasSponsorshipEnabled(chainId: number): boolean {
  return GAS_SPONSORED_CHAIN_IDS.has(chainId);
}

export function shouldSponsorTransaction(wallet: ConnectedWallet, chainId: number): boolean {
  return isPrivyEmbeddedWallet(wallet) && isGasSponsorshipEnabled(chainId);
}

/** Build a Privy `UnsignedTransactionRequest` from our wagmi-shaped step args. */
export function buildSponsoredTransactionRequest(
  args: TxStepArgs,
  opts: {
    chainId: number;
    from: `0x${string}`;
    gasLimit?: bigint;
    maxFeePerGas?: bigint;
    maxPriorityFeePerGas?: bigint;
  },
) {
  const data = encodeFunctionData({
    abi: args.abi as Abi,
    functionName: args.functionName,
    args: args.args as readonly unknown[],
  });

  return {
    from: opts.from,
    to: args.address,
    chainId: opts.chainId,
    data,
    ...(args.value !== undefined ? { value: toHex(args.value) } : {}),
    ...(opts.gasLimit !== undefined ? { gasLimit: toHex(opts.gasLimit) } : {}),
    ...(opts.maxFeePerGas !== undefined ? { maxFeePerGas: toHex(opts.maxFeePerGas) } : {}),
    ...(opts.maxPriorityFeePerGas !== undefined
      ? { maxPriorityFeePerGas: toHex(opts.maxPriorityFeePerGas) }
      : {}),
  };
}

/** Hide Privy confirmation modals for headless, gas-sponsored embedded-wallet txs. */
export const SPONSORED_TX_UI_OPTIONS = {
  showWalletUIs: false,
} as const;
