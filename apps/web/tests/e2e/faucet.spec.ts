import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

test.describe('Faucet page', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test('renders both steps + the gas-covered badge', async ({ page }) => {
    await page.goto('/faucet');
    await expect(page).toHaveTitle(/Faucet/);
    await expect(page.getByText(/Gas covered by Revalon/i)).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Step 1 — Get your test stablecoins/i }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Step 2 — Mint mock Polymarket positions/i }),
    ).toBeVisible();
  });

  test('lists the two allowlisted Polymarket markets from the API', async ({ page }) => {
    await page.goto('/faucet');
    await expect(page.getByText('ETH > $3000 by Jun 1')).toBeVisible();
    await expect(page.getByText('BTC > $70k by May 31')).toBeVisible();
  });

  test('shows the three onward CTAs', async ({ page }) => {
    await page.goto('/faucet');
    // /portfolio is referenced multiple times (success state link, onward CTA),
    // so just check the destinations exist somewhere on the page.
    const portfolioLink = page.locator('a[href="/portfolio"]').first();
    await expect(portfolioLink).toBeVisible();
    await expect(page.locator('a[href="/borrow"]').first()).toBeVisible();
    await expect(page.locator('a[href="/earn"]').first()).toBeVisible();
  });

  test('renders the empty-state warning when the markets endpoint is empty', async ({ page }) => {
    // Override the markets fixture to be empty.
    await page.route('**/api/v1/faucet/markets', async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          markets: [],
          cooldownSeconds: 86400,
          pusdAddress: '0xFF255E06eFc490B4364becc964A3f70F14409F3d',
          usdcAddress: '0x30Cfd434fC5965027F145682D41A303dE9bf98d7',
        },
      });
    });
    await page.goto('/faucet');
    await expect(
      page.getByText(/No markets in the allowlist yet/i),
    ).toBeVisible();
  });
});
