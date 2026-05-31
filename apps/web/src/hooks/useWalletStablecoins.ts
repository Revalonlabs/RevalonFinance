'use client';

import { useQuery } from '@tanstack/react-query';
import { Faucet } from '@revalon/sdk';
import { usePublicClient, type UsePublicClientReturnType } from 'wagmi';

import { getClient } from '@/lib/api';
import { devPollIntervalMs } from '@/lib/dev-poll-interval';
import {
  buildWalletStablecoinBalances,
  getMockUsdcAddress,
  getSettlementAssetAddress,
  type WalletStablecoinBalances,
} from '@/lib/wallet-stablecoins';

const erc20BalanceOfAbi = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const;

async function readErc20Balance(
  client: NonNullable<UsePublicClientReturnType>,
  token: `0x${string}`,
  owner: `0x${string}`,
): Promise<string> {
  const balance = await client.readContract({
    address: token,
    abi: erc20BalanceOfAbi,
    functionName: 'balanceOf',
    args: [owner],
  });
  return balance.toString();
}

async function fetchWalletStablecoins(
  address: string,
  publicClient: UsePublicClientReturnType,
): Promise<WalletStablecoinBalances> {
  try {
    const status = await Faucet.getStatus(getClient(), address);
    // Faucet API: balancePusdAtomic = settlement (MockPUSD), balanceUsdcAtomic = MockUSDC.
    return buildWalletStablecoinBalances(status.balancePusdAtomic, status.balanceUsdcAtomic);
  } catch {
    if (!publicClient) {
      return buildWalletStablecoinBalances('0', '0');
    }

    const owner = address as `0x${string}`;
    const settlementAddress = getSettlementAssetAddress();
    const settlementBal = await readErc20Balance(publicClient, settlementAddress, owner);
    const mockUsdcAddress = getMockUsdcAddress();
    const testnetUsdcBal =
      mockUsdcAddress && mockUsdcAddress.toLowerCase() !== settlementAddress.toLowerCase()
        ? await readErc20Balance(publicClient, mockUsdcAddress, owner)
        : '0';

    return buildWalletStablecoinBalances(settlementBal, testnetUsdcBal);
  }
}

export function useWalletStablecoins(address: string | undefined) {
  const publicClient = usePublicClient();

  return useQuery({
    queryKey: ['wallet-stablecoins', address, getSettlementAssetAddress(), getMockUsdcAddress()],
    enabled: !!address,
    queryFn: () => fetchWalletStablecoins(address!, publicClient),
    staleTime: devPollIntervalMs(15_000, 60_000),
    refetchInterval: devPollIntervalMs(30_000, 120_000),
  });
}
