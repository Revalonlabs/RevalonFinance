export function getSettlementAssetAddress(): `0x${string}` {
  return (process.env.NEXT_PUBLIC_SETTLEMENT_ASSET_ADDRESS ??
    '0xc5042012c7B52652624f8Eb1aF8cf250C28f8262') as `0x${string}`;
}

export function getMockUsdcAddress(): `0x${string}` | undefined {
  const address = process.env.NEXT_PUBLIC_MOCK_USDC_ADDRESS?.trim();
  return address ? (address as `0x${string}`) : undefined;
}

export type SettlementSymbol = 'USDC' | 'pUSD';

export type WalletStablecoinBalances = {
  /** On-chain settlement token — borrow, repay, and pool deposits use this. */
  settlementAtomic: string;
  settlementSymbol: SettlementSymbol;
  /** Testnet-only MockUSDC when it is a different contract from settlement. */
  testnetUsdcAtomic?: string;
  hasSeparateTestnetUsdc: boolean;
};

/** True on Amoy when MockPUSD (settlement) and MockUSDC (Kalshi drip) are distinct. */
export function hasSeparateTestnetMockUsdc(): boolean {
  const mockUsdc = getMockUsdcAddress();
  return !!mockUsdc && mockUsdc.toLowerCase() !== getSettlementAssetAddress().toLowerCase();
}

export function settlementDisplaySymbol(): SettlementSymbol {
  return hasSeparateTestnetMockUsdc() ? 'pUSD' : 'USDC';
}

export function buildWalletStablecoinBalances(
  settlementAtomic: string,
  testnetUsdcAtomic: string,
): WalletStablecoinBalances {
  const hasSeparateTestnetUsdc = hasSeparateTestnetMockUsdc();
  return {
    settlementAtomic,
    settlementSymbol: settlementDisplaySymbol(),
    testnetUsdcAtomic: hasSeparateTestnetUsdc ? testnetUsdcAtomic : undefined,
    hasSeparateTestnetUsdc,
  };
}

export function settlementWalletLabel(_symbol: SettlementSymbol): string {
  return 'In wallet';
}

export function settlementWalletTooltip(symbol: SettlementSymbol): string {
  if (symbol === 'pUSD') {
    return 'Testnet cash for borrow, repay, and earn.';
  }
  return 'Cash for borrow, repay, and earn.';
}

export function testnetUsdcWalletTooltip(): string {
  return 'Extra testnet token for Kalshi later. Not for Polymarket loans.';
}
