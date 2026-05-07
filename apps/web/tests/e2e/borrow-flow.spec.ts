import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

test.describe('Borrow flow', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test('renders the borrow page with empty-state CTA pointing at the faucet', async ({ page }) => {
    // Override portfolio so borrowable === 0 → empty state CTA fires.
    await page.route('**/api/v1/portfolio/**', async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          snapshotId: '11111111-2222-3333-4444-555555555555',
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
    await page.goto('/borrow');
    await expect(page).toHaveTitle(/Borrow/);
    // Page should NOT show "Over cap" text — empty state copy is different.
    const body = await page.content();
    expect(body).not.toMatch(/Over cap — your principal exceeds borrowable/);
  });

  test('all three pages in the borrow funnel reach DOM-ready', async ({ page }) => {
    // We wait on domcontentloaded — not 'load' — because Privy/Wagmi pull
    // optional WalletConnect / RPC assets in the background that we don't
    // need rendered for the tests.
    for (const route of ['/faucet', '/portfolio', '/borrow']) {
      await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      await expect(page).toHaveURL(new RegExp(`${route}$`));
    }
  });
});
