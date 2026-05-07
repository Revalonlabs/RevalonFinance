/**
 * Helpers for root layout: only load real Google tags, not template placeholders from .env.example.
 */

/** GA4 Measurement ID format (Web stream property). Example: G-XYJX4SLTN4 */
const GA_MEASUREMENT_ID = /^G-[A-Z0-9]+$/i;

/** Google Tag Manager container format. Example: GTM-K7FJ9XQ */
const GTM_CONTAINER_ID = /^GTM-[A-Z0-9]+$/i;

/**
 * Loads gtag.js when the value looks like a GA4 Measurement ID (G-xxxxxxxxxx).
 */
export function shouldLoadGa4(measurementId: string | undefined): boolean {
  const id = measurementId?.trim() ?? '';
  return GA_MEASUREMENT_ID.test(id);
}

/**
 * Loads Google Tag Manager when a real container ID is configured.
 * .env.example uses GTM-XXXXXXX — that must NOT inject a bogus script tag.
 */
export function shouldLoadGtm(containerId: string | undefined): boolean {
  const id = containerId?.trim() ?? '';
  if (!id) return false;
  if (id.toUpperCase() === 'GTM-XXXXXXX') return false;
  return GTM_CONTAINER_ID.test(id);
}

/**
 * Hotjar Site IDs are positive integers (no prefix). The official snippet pulls
 * `https://static.hotjar.com/c/hotjar-${HJID}.js?sv=${HJSV}`. We refuse to load
 * anything that doesn't parse as a clean positive integer so .env placeholders
 * (e.g. "YOUR_HOTJAR_ID") cannot leak into the page.
 */
export function shouldLoadHotjar(hjid: string | undefined): boolean {
  const trimmed = (hjid ?? '').trim();
  if (!trimmed) return false;
  if (!/^[0-9]+$/.test(trimmed)) return false;
  const n = Number(trimmed);
  return Number.isInteger(n) && n > 0 && n < 1e12; // sanity-bound
}
