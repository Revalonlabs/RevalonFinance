'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWriteContract, usePublicClient } from 'wagmi';
import { Pool } from '@revalon/sdk';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';
import { track } from '@/lib/analytics';
import { eip1559GasOverrides } from '@/lib/eip1559-gas';
import { formatTransactionError } from '@/lib/tx-errors';
import { toast } from 'sonner';

const SETTLEMENT_ASSET_ADDRESS = (process.env.NEXT_PUBLIC_SETTLEMENT_ASSET_ADDRESS ??
  '0xFF255E06eFc490B4364becc964A3f70F14409F3d') as `0x${string}`;
const LENDING_POOL_ADDRESS = (process.env.NEXT_PUBLIC_LENDING_POOL_ADDRESS ??
  '0xaE4b09239899B7C0212Fa2533719ab16f9C829c7') as `0x${string}`;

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
] as const;

export function usePoolStats() {
  // Push-driven via RealtimeProvider `pool.updated` events. The fallback
  // long-poll catches drift if the user has SSE disabled.
  return useQuery({
    queryKey: ['pool-stats'],
    queryFn: () => Pool.getPoolStats(getClient()),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000, // safety net only; SSE is primary
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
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
  // SSE pushes `lender.deposited` / `lender.withdrew` per address.
  return useQuery({
    queryKey: ['lender-position', address],
    enabled: !!address && authenticated && hasToken,
    queryFn: () => Pool.getLenderPosition(getClient(), address!),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}

export function useDepositToPool(address: string | undefined) {
  const qc = useQueryClient();
  const publicClient = usePublicClient();
  const { writeContractAsync, isPending: isWalletPending, error: walletError } = useWriteContract();

  const mutation = useMutation({
    mutationFn: async (usdcAtomic: string) => {
      if (!address) throw new Error('Connect a wallet before depositing');
      if (!publicClient) throw new Error('No RPC client. Reconnect your wallet and retry.');
      const amount = BigInt(usdcAtomic);
      if (amount <= 0n) throw new Error('Deposit amount must be greater than zero');

      track.depositInitiated({ amountUsdc: usdcAtomic });

      const gasApprove = await eip1559GasOverrides(publicClient);
      await writeContractAsync({
        abi: erc20ApproveAbi,
        address: SETTLEMENT_ASSET_ADDRESS,
        functionName: 'approve',
        args: [LENDING_POOL_ADDRESS, amount],
        maxFeePerGas: gasApprove.maxFeePerGas,
        maxPriorityFeePerGas: gasApprove.maxPriorityFeePerGas,
      });

      const gasDeposit = await eip1559GasOverrides(publicClient);
      const txHash = await writeContractAsync({
        abi: lendingPoolAbi,
        address: LENDING_POOL_ADDRESS,
        functionName: 'deposit',
        args: [amount],
        maxFeePerGas: gasDeposit.maxFeePerGas,
        maxPriorityFeePerGas: gasDeposit.maxPriorityFeePerGas,
      });

      await Pool.recordDepositSubmission(getClient(), {
        txHash,
        usdcAtomic,
      });
      return txHash;
    },
    onSuccess: (txHash, usdcAtomic) => {
      track.depositSubmitted({ amountUsdc: usdcAtomic, txHash });
      qc.invalidateQueries({ queryKey: ['pool-stats'] });
      qc.invalidateQueries({ queryKey: ['lender-position', address] });
      toast.success('Deposit submitted', {
        description: `${txHash.slice(0, 10)}…${txHash.slice(-8)}`,
      });
    },
    onError: (err) => {
      toast.error('Deposit failed', { description: formatTransactionError(err) });
    },
  });

  return {
    ...mutation,
    isPending: mutation.isPending || isWalletPending,
    error: mutation.error ?? walletError,
  };
}
