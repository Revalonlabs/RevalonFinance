/**
 * Sentry client init.
 *
 * Loaded by the Next.js Sentry SDK on the browser. We init only when a DSN
 * is present so dev builds without Sentry stay silent (no warnings, no
 * accidental sample uploads).
 *
 * Spec reference: §14 Observability + RUM.
 */
import * as Sentry from '@sentry/nextjs';

// Expose the SDK on `window.Sentry` so client modules (FinancialErrorBoundary,
// lib/instrumentation, TxFlow) can reach captureException / metrics WITHOUT a
// static `import '@sentry/nextjs'`. A static import in client code makes
// webpack trace the full server graph (@sentry/node + @fastify/otel + OTel)
// into the client bundle and emit "Critical dependency" warnings on every
// compile. Reading off `window` keeps the SDK fully client-only.
if (typeof window !== 'undefined') {
  (window as unknown as { Sentry: typeof Sentry }).Sentry = Sentry;
}

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    // Performance + replays are opt-in via env so we don't surprise users with
    // session replay collection. Set `NEXT_PUBLIC_SENTRY_TRACES=0.1` etc.
    tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES ?? '0'),
    replaysSessionSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_REPLAYS ?? '0'),
    replaysOnErrorSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_REPLAYS_ON_ERROR ?? '0'),
    // Cut noise from extensions and browser quirks.
    ignoreErrors: [
      'ResizeObserver loop limit exceeded',
      'ResizeObserver loop completed with undelivered notifications.',
      'Non-Error promise rejection captured',
      // wallet-extension errors that we already surface in-app via tx-errors
      /User rejected the request/i,
      /MetaMask Tx Signature: User denied/i,
    ],
    integrations: [
      Sentry.browserTracingIntegration?.(),
      // Replay is heavy — only attach when sample rate > 0.
      Number(process.env.NEXT_PUBLIC_SENTRY_REPLAYS ?? '0') > 0
        ? Sentry.replayIntegration?.({ maskAllText: true, blockAllMedia: true })
        : undefined,
    ].filter(Boolean) as Sentry.Integration[],
    // Scrub potentially-sensitive request bodies before they leave the browser.
    beforeSend(event) {
      if (event.request?.headers) {
        delete event.request.headers.Authorization;
        delete event.request.headers.authorization;
        delete event.request.headers.Cookie;
        delete event.request.headers.cookie;
      }
      return event;
    },
  });
}
