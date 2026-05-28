import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

// ─── Mock @privy-io/react-auth before importing the page ──────────────
vi.mock('@privy-io/react-auth', () => ({
  usePrivy: () => ({
    ready: true,
    authenticated: true,
    login: vi.fn(),
  }),
  useWallets: () => ({ wallets: [] }),
}));

vi.mock('wagmi', () => ({
  useWriteContract: () => ({
    writeContractAsync: vi.fn(),
    isPending: false,
    error: null,
  }),
  usePublicClient: () => ({}),
}));

vi.mock('@/lib/tx/useTxFlow', () => ({
  useTxFlow: () => ({
    execute: vi.fn().mockResolvedValue(['0x' + 'a'.repeat(64)]),
    isPending: false,
    error: null,
  }),
}));

vi.mock('@/hooks/useWallet', () => ({
  useWalletAddress: () => '0x000000000000000000000000000000000000abcd',
}));

vi.mock('@/lib/api', () => ({
  getClient: () => ({}),
}));

vi.mock('@/lib/analytics', () => ({
  track: {
    faucetViewed: vi.fn(),
    faucetClaimRequested: vi.fn(),
    faucetClaimSucceeded: vi.fn(),
    faucetClaimFailed: vi.fn(),
    faucetCtfMinted: vi.fn(),
  },
}));

vi.mock('@revalon/sdk', () => ({
  Faucet: {
    listMarkets: vi.fn().mockResolvedValue({
      markets: [
        {
          conditionId: '0x' + 'aa'.repeat(32),
          title: 'ETH > $3000 by Jun 1',
          yesTokenId: '1',
          noTokenId: '2',
          yesAtomic: '100000000',
          noAtomic: '100000000',
        },
      ],
      cooldownSeconds: 86400,
      pusdAddress: '0xFF255E06eFc490B4364becc964A3f70F14409F3d',
      usdcAddress: '0x30Cfd434fC5965027F145682D41A303dE9bf98d7',
    }),
    getStatus: vi.fn().mockResolvedValue({
      address: '0x000000000000000000000000000000000000abcd',
      cooldownUntil: 0,
      cooldownSeconds: 0,
      lastClaimTs: 0,
      balancePolWei: '0',
      balancePusdAtomic: '0',
      balanceUsdcAtomic: '0',
      markets: [],
      enabled: true,
      gasCovered: true,
    }),
    claim: vi.fn(),
  },
}));

import FaucetPage from '@/app/faucet/page';

function renderWithQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('Faucet page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders meta hints and step sections', async () => {
    renderWithQuery(<FaucetPage />);
    expect(screen.getByText(/Gas covered/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Faucet/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Stablecoins' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mock positions' })).toBeInTheDocument();
    expect(screen.getByText(/Gas covered by Revalon/i)).toBeInTheDocument();
  });

  it('shows claim button when no cooldown is active', async () => {
    renderWithQuery(<FaucetPage />);
    expect(await screen.findByRole('button', { name: /Claim pUSD \+ USDC/i })).toBeInTheDocument();
  });
});
