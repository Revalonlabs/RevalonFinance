import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendTransactionMock = vi.fn();
const writeContractAsyncMock = vi.fn();

vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => ({ authenticated: true }),
  useSendTransaction: () => ({ sendTransaction: sendTransactionMock }),
}));

vi.mock('wagmi', () => ({
  usePublicClient: () => mockPublicClient,
  useWriteContract: () => ({
    writeContractAsync: writeContractAsyncMock,
    isPending: false,
    error: null,
  }),
}));

vi.mock('@/hooks/useEnsureSigner', () => ({
  useEnsureSigner: () => ({
    resolve: vi.fn(async () => ({
      address: '0x1234567890123456789012345678901234567890',
      walletClientType: 'privy',
      connectorType: 'embedded',
    })),
  }),
}));

vi.mock('@/lib/offline/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('@/lib/eip1559-gas', () => ({
  eip1559GasOverrides: vi.fn(async () => ({
    maxFeePerGas: 100n * 10n ** 9n,
    maxPriorityFeePerGas: 32n * 10n ** 9n,
  })),
}));

const mockPublicClient = {
  chain: { id: 80002 },
  estimateContractGas: vi.fn(async () => 200_000n),
  waitForTransactionReceipt: vi.fn(async () => ({
    status: 'success',
    blockNumber: 1n,
  })),
  getChainId: vi.fn(async () => 80002),
};

import { useTxFlow } from '@/lib/tx/useTxFlow';
import { useTxStore } from '@/lib/tx/store';

const approveAbi = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ type: 'bool' }],
  },
] as const;

describe('useTxFlow gas sponsorship', () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    vi.clearAllMocks();
    useTxStore.getState().reset();
    sendTransactionMock.mockResolvedValue({ hash: '0xsponsored' });
    writeContractAsyncMock.mockResolvedValue('0xwagmi');
  });

  it('uses Privy sendTransaction with sponsor:true for embedded wallets on Amoy', async () => {
    const { result } = renderHook(() => useTxFlow(), { wrapper });

    await act(async () => {
      await result.current.execute({
        action: {
          kind: 'deposit_pool',
          depositor: '0x1234567890123456789012345678901234567890',
          assetAtomic: '1000000',
        },
        signer: '0x1234567890123456789012345678901234567890',
        steps: [
          {
            label: 'Approving USDC',
            build: () => ({
              address: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd' as const,
              abi: approveAbi,
              functionName: 'approve',
              args: ['0x0000000000000000000000000000000000000001', 1000n] as const,
            }),
          },
        ],
      });
    });

    expect(sendTransactionMock).toHaveBeenCalledTimes(1);
    expect(sendTransactionMock).toHaveBeenCalledWith(
      expect.objectContaining({
        chainId: 80002,
        to: '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd',
        data: expect.stringMatching(/^0x[a-f0-9]+$/i),
      }),
      expect.objectContaining({
        sponsor: true,
        uiOptions: { showWalletUIs: false },
        address: '0x1234567890123456789012345678901234567890',
      }),
    );
    expect(writeContractAsyncMock).not.toHaveBeenCalled();
  });
});
