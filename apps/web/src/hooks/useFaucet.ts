'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Faucet } from '@revalon/sdk';

import { getClient } from '@/lib/api';
import { track } from '@/lib/analytics';
import { useTxFlow } from '@/lib/tx/useTxFlow';

const MOCK_CTF_ADDRESS = (process.env.NEXT_PUBLIC_CTF_CONTRACT_ADDRESS ??
  '0xa71B9CAa063DA72b67c1f41e54cfd8bbE579B39D') as `0x${string}`;

export function useFaucetConditions() {
  return useQuery({
    queryKey: ['faucet', 'conditions'],
    queryFn: () => Faucet.listMarkets(getClient()),
    staleTime: 60_000,
  });
}

export function useFaucetStatus(address: string | undefined) {
  return useQuery({
    queryKey: ['faucet', 'status', address],
    enabled: !!address,
    queryFn: () => Faucet.getStatus(getClient(), address!),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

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
        positions_count: receipt.marketsCount,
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
  const txFlow = useTxFlow();

  return {
    isPending: txFlow.isPending,
    error: txFlow.error,
    mintAsync: async (params: {
      conditionId: `0x${string}`;
      yesAtomic: string;
      noAtomic: string;
    }) => {
      if (!walletAddress) throw new Error('Connect a wallet before minting positions');

      const hashes = await txFlow.execute({
        action: { kind: 'claim_faucet', asset: 'ctf', claimant: walletAddress },
        signer: walletAddress,
        steps: [
          {
            label: 'Minting test positions',
            build: () => ({
              address: MOCK_CTF_ADDRESS,
              abi: mintTestPositionsAbi,
              functionName: 'mintTestPositions',
              args: [
                params.conditionId,
                BigInt(params.yesAtomic),
                BigInt(params.noAtomic),
              ] as const,
            }),
          },
        ],
        invalidate: walletAddress
          ? [
              ['portfolio', walletAddress],
              ['faucet', 'status', walletAddress],
            ]
          : [],
        onSuccess: (txHashes) => {
          const hash = txHashes[0]!;
          track.faucetCtfMinted({
            condition_id_prefix: params.conditionId.slice(0, 10),
            tx_hash: hash,
          });
        },
        successMessage: {
          title: 'Positions minted',
          announce: 'Test market positions minted to your wallet.',
        },
        failureMessage: { title: 'Mint failed' },
      });

      return hashes[0]!;
    },
  };
}
