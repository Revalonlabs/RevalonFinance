import { expect, test } from '@playwright/test';
import { installApiMocks } from './fixtures/apiMocks';

test.describe('Landing page', () => {
  test.beforeEach(async ({ page }) => {
    await installApiMocks(page);
  });

  test('renders headline + faucet nav tab', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Revalon Finance/);
    await expect(page.getByRole('navigation').getByRole('link', { name: /faucet/i })).toBeVisible();
  });

  test('does NOT inject GA4 / GTM / Hotjar when env values are missing or placeholders', async ({
    page,
  }) => {
    await page.goto('/');
    // GA4 only fires when NEXT_PUBLIC_GA_MEASUREMENT_ID is set; we leave it empty in tests.
    const ga = await page.locator('script[src*="googletagmanager.com/gtag"]').count();
    expect(ga).toBe(0);
    // Hotjar should be skipped when NEXT_PUBLIC_HOTJAR_ID is a non-numeric placeholder.
    const hj = await page.locator('script[src*="static.hotjar.com"]').count();
    expect(hj).toBe(0);
  });

  test('robots.txt resolves and disallows /admin', async ({ page }) => {
    const res = await page.request.get('/robots.txt', { timeout: 20_000 });
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/Disallow: \/admin/);
    expect(body).toMatch(/Sitemap:/);
  });

  test('sitemap.xml resolves and includes /faucet', async ({ page }) => {
    const res = await page.request.get('/sitemap.xml', { timeout: 20_000 });
    expect(res.status()).toBe(200);
    const body = await res.text();
    expect(body).toContain('/faucet');
    expect(body).toContain('/borrow');
    expect(body).toContain('/earn');
  });
});
