import { defineConfig, devices } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Revalon Finance E2E config.
 *
 * Specs live in tests/e2e/. The Go API is mocked at the network layer via
 * `page.route()` so no live backend is required. Privy is initialised with
 * the real testnet app id from .env so the provider does not error out on
 * load — tests deliberately avoid sign-in flows and focus on the public UI.
 */
function loadEnv(): Record<string, string> {
  const root = path.resolve(__dirname, '..', '..');
  const envPath = path.join(root, '.env');
  if (!existsSync(envPath)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (k.startsWith('NEXT_PUBLIC_')) out[k] = v;
  }
  return out;
}
const rootEnv = loadEnv();
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3001',
    trace: 'on-first-retry',
    actionTimeout: 5_000,
    navigationTimeout: 15_000,
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-safari',
      use: { ...devices['iPhone 14'] },
    },
  ],
  webServer: {
    command: 'PORT=3001 pnpm exec next dev --turbopack -p 3001',
    url: 'http://localhost:3001',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      // Use the real Privy testnet app id from /.env so PrivyProvider
      // initialises cleanly. Tests never trigger sign-in.
      NEXT_PUBLIC_PRIVY_APP_ID: rootEnv.NEXT_PUBLIC_PRIVY_APP_ID ?? '',
      NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID: rootEnv.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID ?? '',
      NEXT_PUBLIC_API_URL: 'http://localhost:3001',
      NEXT_PUBLIC_CHAIN_ID: '80002',
      NEXT_PUBLIC_CTF_CONTRACT_ADDRESS:
        rootEnv.NEXT_PUBLIC_CTF_CONTRACT_ADDRESS ?? '0xa71B9CAa063DA72b67c1f41e54cfd8bbE579B39D',
      // Disable analytics in tests — empty / placeholder values prevent script injection.
      NEXT_PUBLIC_GA_MEASUREMENT_ID: '',
      NEXT_PUBLIC_GTM_ID: 'GTM-XXXXXXX', // template placeholder — should NOT inject GTM
      NEXT_PUBLIC_HOTJAR_ID: 'YOUR_HOTJAR_ID', // garbage — should NOT inject Hotjar
      NEXT_PUBLIC_CONTENTSQUARE_UXA_URL: '',
      // E2E mocks the API and never redeems invites — skip the private-beta gate.
      NEXT_PUBLIC_BETA_GATE_DISABLED: '1',
      NEXT_PUBLIC_E2E_BYPASS_AUTH: '1',
      E2E_SKIP_RSC_PREFETCH: '1',
    },
  },
});
