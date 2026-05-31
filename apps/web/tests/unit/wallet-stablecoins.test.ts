import { describe, expect, it, vi } from 'vitest';

import {
  buildWalletStablecoinBalances,
  settlementDisplaySymbol,
  settlementWalletLabel,
  settlementWalletTooltip,
} from '@/lib/wallet-stablecoins';

describe('wallet-stablecoins', () => {
  it('uses a short wallet label', () => {
    expect(settlementWalletLabel('USDC')).toBe('In wallet');
    expect(settlementWalletLabel('pUSD')).toBe('In wallet');
  });

  it('explains pUSD as the testnet settlement token', () => {
    expect(settlementWalletTooltip('pUSD')).toMatch(/borrow, repay/i);
    expect(settlementWalletTooltip('USDC')).toMatch(/borrow, repay/i);
  });

  it('packages settlement and optional testnet USDC separately', () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SETTLEMENT_ASSET_ADDRESS',
      '0x0000000000000000000000000000000000000001',
    );
    vi.stubEnv('NEXT_PUBLIC_MOCK_USDC_ADDRESS', '0x0000000000000000000000000000000000000002');

    expect(settlementDisplaySymbol()).toBe('pUSD');
    expect(buildWalletStablecoinBalances('1500000000', '1000000000')).toEqual({
      settlementAtomic: '1500000000',
      settlementSymbol: 'pUSD',
      testnetUsdcAtomic: '1000000000',
      hasSeparateTestnetUsdc: true,
    });

    vi.unstubAllEnvs();
  });

  it('treats a single settlement asset as USDC on mainnet-style configs', () => {
    vi.stubEnv(
      'NEXT_PUBLIC_SETTLEMENT_ASSET_ADDRESS',
      '0x0000000000000000000000000000000000000001',
    );
    vi.stubEnv('NEXT_PUBLIC_MOCK_USDC_ADDRESS', '');

    expect(settlementDisplaySymbol()).toBe('USDC');
    expect(buildWalletStablecoinBalances('500000000', '0')).toEqual({
      settlementAtomic: '500000000',
      settlementSymbol: 'USDC',
      testnetUsdcAtomic: undefined,
      hasSeparateTestnetUsdc: false,
    });

    vi.unstubAllEnvs();
  });
});
