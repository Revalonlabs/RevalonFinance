/**
 * Revalon Finance — Service Worker.
 *
 * Strategy:
 *   - Pre-cache the offline shell on install.
 *   - Network-first for navigation requests; if the network fails (and we
 *     are truly offline), fall back to the cached /offline page.
 *   - Same-origin, GET, non-API requests: stale-while-revalidate.
 *   - API requests (/api/*): NEVER intercept — they MUST hit the network so
 *     the user can never see stale loan / portfolio / quote data. Mutations
 *     and EventSource also pass through untouched.
 *
 * Spec reference: §17 Offline Resilience.
 */

const SW_VERSION = 'v1';
const SHELL_CACHE = `revalon-shell-${SW_VERSION}`;
const ASSETS_CACHE = `revalon-assets-${SW_VERSION}`;
const OFFLINE_URL = '/offline';
const SHELL_URLS = [OFFLINE_URL, '/RevalonLogo.jpg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        await cache.addAll(SHELL_URLS);
      } catch (e) {
        // /offline may not exist on first install in dev — degrade gracefully.
        console.warn('[sw] shell prefetch failed', e);
      }
      self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('revalon-') && !k.endsWith(SW_VERSION))
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  );
});

// Receive postMessage("SKIP_WAITING") from the page so the user can update
// without a full reload. The Providers component triggers this when the
// next user navigation occurs.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isApiRequest(url) {
  return url.pathname.startsWith('/api/');
}

function isStreamRequest(req, url) {
  return (
    req.headers.get('accept') === 'text/event-stream' || url.pathname.startsWith('/api/v1/streams/')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept SSE / API — financial data must always be fresh.
  if (isApiRequest(url) || isStreamRequest(request, url)) return;

  // Navigation: network-first, offline fallback.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          return fresh;
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          const offline = await cache.match(OFFLINE_URL);
          return offline ?? new Response('Offline', { status: 503 });
        }
      })(),
    );
    return;
  }

  // Static assets: stale-while-revalidate.
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.match(/\.(?:js|css|svg|png|jpg|jpeg|webp|woff2?)$/u)
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSETS_CACHE);
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((res) => {
            if (res.ok) cache.put(request, res.clone());
            return res;
          })
          .catch(() => null);
        return cached ?? (await network) ?? new Response('', { status: 504 });
      })(),
    );
  }
});
