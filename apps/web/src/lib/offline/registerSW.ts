/**
 * Service worker registration.
 *
 * Loaded once from the Providers component. Skips entirely when:
 *   - SSR (no `navigator`)
 *   - HTTP (insecure) — SW requires HTTPS or localhost
 *   - Dev mode (we keep dev fast; SW caching only burns in prod)
 *   - `?nosw=1` query param — emergency disable for support
 *
 * Spec reference: §17 Offline Resilience.
 */

let registered = false;

export function registerServiceWorker(): void {
  if (registered) return;
  if (typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  if (process.env.NODE_ENV !== 'production') return;
  if (window.location.search.includes('nosw=1')) return;

  registered = true;

  const onLoad = () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        // Auto-update when a new SW is found.
        reg.addEventListener('updatefound', () => {
          const next = reg.installing;
          if (!next) return;
          next.addEventListener('statechange', () => {
            if (next.state === 'installed' && navigator.serviceWorker.controller) {
              // Newer version available — apply on next navigation.
              try {
                next.postMessage({ type: 'SKIP_WAITING' });
              } catch {
                /* ignore */
              }
            }
          });
        });
      })
      .catch((err) => {
        // Failure shouldn't break the app — just log for triage.
        if (process.env.NODE_ENV !== 'production') {
          console.warn('[sw] registration failed', err);
        }
      });
  };

  if (document.readyState === 'complete') {
    onLoad();
  } else {
    window.addEventListener('load', onLoad, { once: true });
  }
}
