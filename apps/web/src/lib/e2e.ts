/** Playwright-only toggles — never enable in production deploys. */
export function isE2eBypassAuth(): boolean {
  return process.env.NEXT_PUBLIC_E2E_BYPASS_AUTH === '1';
}

export function isE2eSkipRscPrefetch(): boolean {
  return process.env.E2E_SKIP_RSC_PREFETCH === '1';
}
