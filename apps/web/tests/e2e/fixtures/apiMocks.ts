import type { Page } from '@playwright/test';

/**
 * Faucet API fixtures — what the in-house Go faucet returns to the frontend.
 * Used by all E2E specs that hit /api/v1/faucet/*.
 */
export const FAUCET_MARKETS = {
  markets: [
    {
      conditionId: '0x' + 'aa'.repeat(32),
      title: 'ETH > $3000 by Jun 1',
      yesTokenId: '1',
      noTokenId: '2',
      yesAtomic: '120000000',
      noAtomic: '120000000',
    },
    {
      conditionId: '0x' + 'bb'.repeat(32),
      title: 'BTC > $70k by May 31',
      yesTokenId: '3',
      noTokenId: '4',
      yesAtomic: '120000000',
      noAtomic: '120000000',
    },
  ],
  cooldownSeconds: 86400,
  pusdAddress: '0xFF255E06eFc490B4364becc964A3f70F14409F3d',
  usdcAddress: '0x30Cfd434fC5965027F145682D41A303dE9bf98d7',
};

export const FAUCET_STATUS = {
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
};

export const POOL_STATS = {
  totalDepositsAtomic: '5000000000',
  totalLenderAssetsAtomic: '5000000000',
  deployedCapitalAtomic: '0',
  reserveFundAtomic: '0',
  apyBps: 1000,
  trailing30dApyBps: 1000,
  utilisationBps: 0,
  exchangeRate: '1.000000',
  zone: 'idle',
  withdrawalQueueDepthAtomic: '0',
  reserveTopupBudgetAtomic: '500000000',
};

/**
 * Install all default API mocks on a page so tests don't need a real Go backend.
 * Tests can layer their own page.route() calls AFTER this for spec-specific data.
 */
export async function installApiMocks(page: Page) {
  await page.route('**/api/v1/faucet/markets', async (route) => {
    await route.fulfill({ status: 200, json: FAUCET_MARKETS });
  });
  await page.route('**/api/v1/faucet/status/**', async (route) => {
    await route.fulfill({ status: 200, json: FAUCET_STATUS });
  });
  await page.route('**/api/v1/pool/stats', async (route) => {
    await route.fulfill({ status: 200, json: POOL_STATS });
  });
  await page.route('**/api/v1/pool/apy/history**', async (route) => {
    await route.fulfill({ status: 200, json: { points: [] } });
  });
  // Other routes — return empty so the page renders without spinning forever.
  await page.route('**/api/v1/portfolio/**', async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        snapshotId: '00000000-0000-0000-0000-000000000000',
        legs: [],
        breakdown: {
          floorAtomic: '0',
          riskAtomic: '0',
          unsupportedAtomic: '0',
          borrowableNowAtomic: '0',
        },
        policyVersion: 1,
      },
    });
  });
  // List endpoint only — do not shadow GET /api/v1/loans/:loanId (specs add their own mocks).
  await page.route(/\/api\/v1\/loans(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 200, json: { loans: [], pendingOpens: [] } });
  });
  await page.route(/\/api\/v1\/loans\/0x[a-fA-F0-9]+\/drift$/, async (route) => {
    await route.fulfill({ status: 200, json: { states: [] } });
  });
}
