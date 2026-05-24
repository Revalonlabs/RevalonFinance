'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWriteContract } from 'wagmi';
import { Faucet } from '@revalon/sdk';
import { getClient } from '@/lib/api';
import { track } from '@/lib/analytics';

const MOCK_CTF_ADDRESS = (process.env.NEXT_PUBLIC_CTF_CONTRACT_ADDRESS ??
  '0xa71B9CAa063DA72b67c1f41e54cfd8bbE579B39D') as `0x${string}`;

/**
 * Public — no wallet needed. Loads the allowlisted Polymarket markets +
 * configured drip amounts so the page can render before the user signs in.
 */
export function useFaucetMarkets() {
  return useQuery({
    queryKey: ['faucet', 'markets'],
    queryFn: () => Faucet.listMarkets(getClient()),
    staleTime: 60_000,
  });
}

/**
 * Per-wallet faucet status — balances, cooldown, last claim. Polled every 30s
 * while the page is open so the cooldown countdown stays fresh.
 */
export function useFaucetStatus(address: string | undefined) {
  return useQuery({
    queryKey: ['faucet', 'status', address],
    enabled: !!address,
    queryFn: () => Faucet.getStatus(getClient(), address!),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

/**
 * Mutation — POST /faucet/claim. On success we invalidate the status query so
 * balances + cooldown refresh immediately, and fire analytics events.
 */
export function useClaimFaucet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (address: string) => {
      track.faucetClaimRequested({ wallet_prefix: address.slice(0, 10) });
      return Faucet.claim(getClient(), address);
    },
    onSuccess: (receipt, address) => {
      track.faucetClaimSucceeded({
        wallet_prefix: address.slice(0, 10),
        markets_count: receipt.marketsCount,
        tx_count: receipt.txHashes.length,
      });
      qc.invalidateQueries({ queryKey: ['faucet', 'status', address] });
      qc.invalidateQueries({ queryKey: ['portfolio', address] });
    },
    onError: (error: unknown, address) => {
      const message = error instanceof Error ? error.message : 'unknown';
      track.faucetClaimFailed({
        wallet_prefix: address.slice(0, 10),
        message,
      });
    },
  });
}

/**
 * MockCTF.mintTestPositions(conditionId, yesQty, noQty) — invoked with the
 * user's signer (paid for with the POL we just dripped). One call per market.
 *
 * The frontend exposes this as a per-market button so users can pick which
 * markets they want to test against.
 */
const mintTestPositionsAbi = [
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

export function useMintCtfPositions(walletAddress: string | undefined) {
  const qc = useQueryClient();
  const { writeContractAsync, isPending, error } = useWriteContract();
  return {
    isPending,
    error,
    mintAsync: async (params: {
      conditionId: `0x${string}`;
      yesAtomic: string;
      noAtomic: string;
    }) => {
      const hash = await writeContractAsync({
        abi: mintTestPositionsAbi,
        address: MOCK_CTF_ADDRESS,
        functionName: 'mintTestPositions',
        args: [params.conditionId, BigInt(params.yesAtomic), BigInt(params.noAtomic)],
      });
      track.faucetCtfMinted({
        condition_id_prefix: params.conditionId.slice(0, 10),
        tx_hash: hash,
      });
      if (walletAddress) {
        qc.invalidateQueries({ queryKey: ['portfolio', walletAddress] });
        qc.invalidateQueries({ queryKey: ['faucet', 'status', walletAddress] });
      }
      return hash;
    },
  };
}
