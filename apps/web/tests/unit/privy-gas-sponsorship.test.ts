import { describe, expect, it } from 'vitest';
import type { ConnectedWallet } from '@privy-io/react-auth';

import {
  buildSponsoredTransactionRequest,
  GAS_SPONSORED_CHAIN_IDS,
  isGasSponsorshipEnabled,
  isPrivyEmbeddedWallet,
  shouldSponsorTransaction,
} from '@/lib/tx/privy-gas-sponsorship';

const mintAbi = [
  {
    type: 'function',
    name: 'mintTestPositions',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'conditionId', type: 'bytes32' },
      { name: 'yesQty', type: 'uint256' },
      { name: 'noQty', type: 'uint256' },
    ],
    outputs: [],
  },
] as const;

function wallet(partial: Partial<ConnectedWallet>): ConnectedWallet {
  return {
    address: '0xabc',
    chainId: 'eip155:80002',
    walletClientType: 'privy',
    connectorType: 'embedded',
    imported: false,
    delegated: false,
    walletIndex: 0,
    ...partial,
  } as ConnectedWallet;
}

describe('privy-gas-sponsorship', () => {
  it('includes Amoy in sponsored chains', () => {
    expect(GAS_SPONSORED_CHAIN_IDS.has(80002)).toBe(true);
    expect(isGasSponsorshipEnabled(80002)).toBe(true);
    expect(isGasSponsorshipEnabled(137)).toBe(false);
  });

  it('detects Privy embedded wallets', () => {
    expect(isPrivyEmbeddedWallet(wallet({ walletClientType: 'privy' }))).toBe(true);
    expect(isPrivyEmbeddedWallet(wallet({ walletClientType: 'privy-v2' }))).toBe(true);
    expect(
      isPrivyEmbeddedWallet(wallet({ connectorType: 'embedded', walletClientType: 'unknown' })),
    ).toBe(true);
    expect(
      isPrivyEmbeddedWallet(wallet({ walletClientType: 'metamask', connectorType: 'injected' })),
    ).toBe(false);
  });

  it('sponsors only embedded wallets on Amoy', () => {
    const embedded = wallet({});
    const metamask = wallet({ walletClientType: 'metamask', connectorType: 'injected' });
    expect(shouldSponsorTransaction(embedded, 80002)).toBe(true);
    expect(shouldSponsorTransaction(metamask, 80002)).toBe(false);
    expect(shouldSponsorTransaction(embedded, 137)).toBe(false);
  });

  it('encodes contract calldata for Privy sendTransaction', () => {
    const from = '0x1234567890123456789012345678901234567890' as const;
    const to = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd' as const;
    const conditionId = `0x${'11'.repeat(32)}` as `0x${string}`;

    const request = buildSponsoredTransactionRequest(
      {
        address: to,
        abi: mintAbi,
        functionName: 'mintTestPositions',
        args: [conditionId, 100n, 200n],
      },
      {
        chainId: 80002,
        from,
        gasLimit: 300_000n,
        maxFeePerGas: 50n * 10n ** 9n,
        maxPriorityFeePerGas: 32n * 10n ** 9n,
      },
    );

    expect(request.from).toBe(from);
    expect(request.to).toBe(to);
    expect(request.chainId).toBe(80002);
    expect(request.gasLimit).toBe('0x493e0');
    expect(request.data).toMatch(/^0x[a-f0-9]+$/i);
    expect(request.data!.length).toBeGreaterThan(10);
  });
});
