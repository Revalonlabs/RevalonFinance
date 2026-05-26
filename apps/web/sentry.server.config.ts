/**
 * Sentry server init (Node runtime — RSC, route handlers, Server Actions).
 *
 * Spec reference: §14 Observability + RUM.
 */
import * as Sentry from '@sentry/nextjs';

const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    release: process.env.SENTRY_RELEASE ?? process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    tracesSampleRate: Number(process.env.SENTRY_TRACES ?? '0'),
    // Server-side: never strip Authorization here; we don't put it in events
    // by default, and tracing needs the request shape intact.
  });
}
