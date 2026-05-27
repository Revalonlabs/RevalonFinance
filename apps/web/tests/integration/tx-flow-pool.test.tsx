/**
 * Integration — pool deposit/withdraw hooks delegate to useTxFlow.
 *
 * Verifies the mutation wrappers validate inputs before hitting the tx
 * pipeline (no wallet / zero amount).
 */
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { useDepositToPool, useWithdrawFromPool } from '@/hooks/usePool';

vi.mock('@/lib/tx/useTxFlow', () => ({
  useTxFlow: () => ({
    execute: vi.fn().mockResolvedValue(['0x' + 'a'.repeat(64)]),
    isPending: false,
    error: null,
  }),
}));

vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => ({ authenticated: true }),
}));

vi.mock('@/hooks/usePrivyAccessToken', () => ({
  useHasUsableAccessToken: () => true,
}));

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe('pool tx-flow hooks', () => {
  it('useDepositToPool rejects without wallet', async () => {
    const { result } = renderHook(() => useDepositToPool(undefined), { wrapper });
    await expect(result.current.mutateAsync('1000000')).rejects.toThrow(/Connect a wallet/);
  });

  it('useWithdrawFromPool rejects zero amount', async () => {
    const { result } = renderHook(
      () => useWithdrawFromPool('0x69b54DB3F0E80EcE0a73Ca253da47a550054C497'),
      { wrapper },
    );
    await expect(result.current.mutateAsync('0')).rejects.toThrow(/greater than zero/);
  });
});
