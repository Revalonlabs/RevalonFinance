import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

/**
 * Loan lifecycle smoke — funnel pages load with mocked API (no chain).
 * Full faucet → borrow → repay on-chain belongs in CI with Anvil; this
 * guards routing + critical CTAs under mock.
 */
test.describe('Loan lifecycle smoke', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test('borrow → loans → earn navigation renders', async ({ page }) => {
    for (const route of ['/borrow', '/loans', '/earn', '/portfolio']) {
      await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 20_000 });
      await expect(page).toHaveURL(new RegExp(`${route.replace('/', '\\/')}$`));
    }
  });

  test('earn manage liquidity card is visible', async ({ page }) => {
    await page.goto('/earn', { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await expect(page.getByText('Manage liquidity')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('tab', { name: 'Deposit' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Withdraw' })).toBeVisible();
  });
});
