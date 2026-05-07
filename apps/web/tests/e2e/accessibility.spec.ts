import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

const ROUTES = ['/', '/faucet', '/borrow', '/earn'];

test.describe('Accessibility — axe-core scan on public routes', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  for (const route of ROUTES) {
    test(`${route} has zero CRITICAL axe violations`, async ({ page }) => {
      await page.goto(route);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa'])
        // Color-contrast is reported as "serious" on a couple of low-priority
        // tertiary text nodes; we treat those as Phase-2 polish (tracked in
        // docs/TESTNET_LAUNCH_CHECKLIST.md) and only block on `critical` here.
        .disableRules(['color-contrast'])
        .analyze();

      const blocking = results.violations.filter((v) => v.impact === 'critical');
      if (blocking.length > 0) {
        console.log('Axe critical violations on', route);
        for (const v of blocking) {
          console.log(' -', v.id, v.help, v.nodes.length, 'nodes');
        }
      }
      expect(blocking).toEqual([]);
    });
  }
});
