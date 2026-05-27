import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

/**
 * Wrong-wallet banner — borrower must sign with the loan's borrower address.
 * Uses API mocks; does not submit a real chain tx.
 */
test.describe('Wrong wallet banner', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test('loan detail shows repay CTA when preview is repayable', async ({ page }) => {
    const loanId = '0x' + 'ab'.repeat(32);
    await page.route(`**/api/v1/loans/${loanId}`, async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          loanId,
          borrowerAddress: '0x1111111111111111111111111111111111111111',
          state: 'active',
          principalAtomic: '100000000',
          feeAtomic: '5000000',
          outstandingDebtAtomic: '105000000',
          debtAtMaturityAtomic: '105000000',
          settlementAsset: 'pUSD',
          openedAt: Math.floor(Date.now() / 1000) - 3600,
          maturityTs: Math.floor(Date.now() / 1000) + 86400,
        },
      });
    });
    await page.route(`**/api/v1/loans/${loanId}/repay-preview`, async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          loanId,
          loanState: 'active',
          repayable: true,
          needsApproval: false,
          hasSufficientBalance: true,
          outstandingDebtAtomic: '105000000',
          totalRepayAtomic: '105000000',
          requiredAllowanceAtomic: '105000000',
          settlementAsset: '0xFF255E06eFc490B4364becc964A3f70F14409F3d',
          loanManagerAddress: '0x7D206bfA7ede448112058f0Ae34E96dc6f0c1F26',
          borrowerAddress: '0x1111111111111111111111111111111111111111',
        },
      });
    });

    await page.goto(`/loans/${loanId}`, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await expect(page.getByRole('button', { name: /repay/i }).first()).toBeVisible({
      timeout: 15_000,
    });
  });
});
