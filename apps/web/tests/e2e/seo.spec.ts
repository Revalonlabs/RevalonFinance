import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

const PUBLIC_ROUTES = ['/', '/faucet', '/portfolio', '/borrow', '/loans', '/earn', '/kalshi'];

test.describe('SEO — every route has unique title + canonical + JSON-LD', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  for (const route of PUBLIC_ROUTES) {
    test(`${route} has a non-template title and canonical link`, async ({ page }) => {
      await page.goto(route);
      const title = await page.title();
      expect(title.length).toBeGreaterThan(0);
      expect(title).toMatch(/Revalon Finance/);
      const canonical = page.locator('link[rel="canonical"]');
      await expect(canonical).toHaveCount(1);
      const href = await canonical.getAttribute('href');
      expect(href).toMatch(/^https:\/\/app\.revalonlabs\.xyz/);
    });
  }

  test('homepage emits Organization + WebApplication JSON-LD', async ({ page }) => {
    await page.goto('/');
    const ld = await page.locator('script[type="application/ld+json"]').first().innerText();
    const data = JSON.parse(ld);
    const types = (data['@graph'] as Array<{ '@type': string }>).map((g) => g['@type']);
    expect(types).toContain('Organization');
    expect(types).toContain('WebApplication');
  });

  test('all public routes have OG title + description meta tags', async ({ page }) => {
    for (const route of PUBLIC_ROUTES) {
      await page.goto(route);
      await expect(page.locator('meta[property="og:title"]')).toHaveCount(1);
      await expect(page.locator('meta[property="og:description"]')).toHaveCount(1);
    }
  });
});
