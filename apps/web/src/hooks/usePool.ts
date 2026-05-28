'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { Pool } from '@revalon/sdk';
import { usePrivy } from '@privy-io/react-auth';

import { getClient } from '@/lib/api';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';
import { track } from '@/lib/analytics';
import { useTxFlow } from '@/lib/tx/useTxFlow';

const SETTLEMENT_ASSET_ADDRESS = (process.env.NEXT_PUBLIC_SETTLEMENT_ASSET_ADDRESS ??
  '0xc5042012c7B52652624f8Eb1aF8cf250C28f8262') as `0x${string}`;
const LENDING_POOL_ADDRESS = (process.env.NEXT_PUBLIC_LENDING_POOL_ADDRESS ??
  '0xF8e79fad3557C7c30996BB61cbB9dd39cB33864d') as `0x${string}`;

const erc20ApproveAbi = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

const lendingPoolAbi = [
  {
    type: 'function',
    name: 'deposit',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'usdcAmount', type: 'uint256' }],
    outputs: [{ name: 'rlUsdcMinted', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'withdraw',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'rlUsdcAmount', type: 'uint256' }],
    outputs: [{ name: 'usdcOut', type: 'uint256' }],
  },
] as const;

export function usePoolStats() {
  return useQuery({
    queryKey: ['pool-stats'],
    queryFn: () => Pool.getPoolStats(getClient()),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

export function useApyHistory(days = 30) {
  return useQuery({
    queryKey: ['apy-history', days],
    queryFn: () => Pool.getApyHistory(getClient(), days),
  });
}

export function useLenderPosition(address: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['lender-position', address],
    enabled: !!address && authenticated && hasToken,
    queryFn: () => Pool.getLenderPosition(getClient(), address!),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

export function useDepositToPool(address: string | undefined) {
  const txFlow = useTxFlow();

  const mutation = useMutation({
    mutationFn: async (usdcAtomic: string) => {
      if (!address) throw new Error('Connect a wallet before depositing');
      const amount = BigInt(usdcAtomic);
      if (amount <= 0n) throw new Error('Deposit amount must be greater than zero');

      track.depositInitiated({ amountUsdc: usdcAtomic });

      const hashes = await txFlow.execute({
        action: { kind: 'deposit_pool', amountAtomic: usdcAtomic, lender: address },
        signer: address,
        steps: [
          {
            label: 'Approving USDC',
            build: () => ({
              address: SETTLEMENT_ASSET_ADDRESS,
              abi: erc20ApproveAbi,
              functionName: 'approve',
              args: [LENDING_POOL_ADDRESS, amount] as const,
            }),
          },
          {
            label: 'Depositing to pool',
            build: () => ({
              address: LENDING_POOL_ADDRESS,
              abi: lendingPoolAbi,
              functionName: 'deposit',
              args: [amount] as const,
            }),
          },
        ],
        invalidate: [['pool-stats'], ['lender-position', address]],
        onSuccess: async (hashes) => {
          const txHash = hashes[hashes.length - 1]!;
          await Pool.recordDepositSubmission(getClient(), { txHash, usdcAtomic });
          track.depositSubmitted({ amountUsdc: usdcAtomic, txHash });
        },
        successMessage: {
          title: 'Deposit submitted',
          description: 'Your rlUSDC balance will update shortly.',
          announce: 'Deposit submitted. rlUSDC balance updating.',
        },
        failureMessage: { title: 'Deposit failed' },
      });
      return hashes[hashes.length - 1]!;
    },
  });

  return {
    ...mutation,
    isPending: mutation.isPending || txFlow.isPending,
    error: mutation.error ?? txFlow.error,
  };
}

export function useWithdrawFromPool(address: string | undefined) {
  const txFlow = useTxFlow();

  const mutation = useMutation({
    mutationFn: async (rlUsdcAtomic: string) => {
      if (!address) throw new Error('Connect a wallet before withdrawing');
      const amount = BigInt(rlUsdcAtomic);
      if (amount <= 0n) throw new Error('Withdraw amount must be greater than zero');

      track.withdrawalRequested({ amountUsdc: rlUsdcAtomic });

      const hashes = await txFlow.execute({
        action: { kind: 'withdraw_pool', rlUsdcAtomic, lender: address },
        signer: address,
        steps: [
          {
            label: 'Withdrawing from pool',
            build: () => ({
              address: LENDING_POOL_ADDRESS,
              abi: lendingPoolAbi,
              functionName: 'withdraw',
              args: [amount] as const,
            }),
          },
        ],
        invalidate: [['pool-stats'], ['lender-position', address]],
        onSuccess: async (hashes) => {
          const txHash = hashes[0]!;
          await Pool.recordWithdrawSubmission(getClient(), { txHash, rlUsdcAtomic });
          track.withdrawalSubmitted({ amountRlUsdc: rlUsdcAtomic, txHash });
        },
        successMessage: {
          title: 'Withdrawal submitted',
          description: 'USDC will arrive in your wallet shortly.',
          announce: 'Withdrawal submitted. USDC redeeming at current exchange rate.',
        },
        failureMessage: { title: 'Withdrawal failed' },
      });
      return hashes[0]!;
    },
  });

  return {
    ...mutation,
    isPending: mutation.isPending || txFlow.isPending,
    error: mutation.error ?? txFlow.error,
  };
}
