import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

/**
 * Admin route guard — the /admin console must never render for a wallet that is
 * not in the admin allowlist. In e2e the admin allowlist env is unset and no
 * admin wallet is authenticated, so the page must show the access gate instead
 * of the console (invite manager, testnet tools, policy controls).
 */
test.describe('Admin route guard', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test('non-admin wallet sees the access gate, not the console', async ({ page }) => {
    await page.goto('/admin', { waitUntil: 'domcontentloaded', timeout: 20_000 });

    await expect(page.getByRole('heading', { name: /admin access only/i })).toBeVisible({
      timeout: 15_000,
    });

    // The console surfaces must be absent for a non-admin viewer.
    await expect(page.getByText(/bad-debt liquidation harness/i)).toHaveCount(0);
    await expect(page.getByText(/policy signer/i)).toHaveCount(0);
  });
});
