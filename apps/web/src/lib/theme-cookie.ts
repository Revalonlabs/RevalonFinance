/** Cookie + localStorage key — must match `revalon-before-interactive-boot` script. */
export const THEME_STORAGE_KEY = 'revalon-theme';

const ONE_YEAR_SEC = 60 * 60 * 24 * 365;

/** Persist theme for SSR (`cookies()` in root layout) + boot script alignment. */
export function writeThemeCookieClient(next: 'dark' | 'light') {
  if (typeof document === 'undefined') return;
  document.cookie = `${THEME_STORAGE_KEY}=${encodeURIComponent(next)};path=/;max-age=${ONE_YEAR_SEC};SameSite=Lax`;
}
