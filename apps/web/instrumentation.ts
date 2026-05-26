/**
 * Next.js instrumentation entrypoint.
 *
 * `register()` runs once when the server process boots — both Node and Edge
 * runtimes call in. We branch on `process.env.NEXT_RUNTIME` so each runtime
 * loads its matching Sentry config. Loading the wrong runtime's config (e.g.
 * the Node SDK from inside the Edge runtime) crashes the build.
 *
 * `onRequestError` forwards RSC + Server Action errors into Sentry without
 * needing per-route try/catch. See:
 * https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 *
 * Spec reference: §14 Observability + RUM.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  } else if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

// Imported lazily so apps without Sentry don't pay the bundle cost.
type SentryModule = typeof import('@sentry/nextjs');
let cachedSentry: SentryModule | null | undefined;
async function getSentry(): Promise<SentryModule | null> {
  if (cachedSentry !== undefined) return cachedSentry;
  try {
    cachedSentry = await import('@sentry/nextjs');
  } catch {
    cachedSentry = null;
  }
  return cachedSentry;
}

export const onRequestError: import('next/dist/server/instrumentation/types').OnRequestError =
  async (err, request, context) => {
    const Sentry = await getSentry();
    if (!Sentry?.captureRequestError) return;
    Sentry.captureRequestError(err, request, context);
  };
