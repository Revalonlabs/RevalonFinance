'use client';

/**
 * instrumentation — RUM marks for the tx flow + web-vitals.
 *
 * Spec reference: §14 Observability + RUM. These marks let us answer:
 *   - p50/p95/p99 time from "user clicks Repay" to "loan closed on-chain"
 *   - % of open_loan mutations that fail at the signing step vs submit
 *   - Whether MetaMask vs embedded wallet has higher tx failure rate
 *
 * We use the browser's `performance.mark/measure` so the marks show up in
 * Chrome devtools Performance tab even without Sentry configured. When
 * Sentry IS configured, the measures are forwarded as metrics.
 */

import type { TxKind, TxStatus } from './tx/store';

type Mark = `tx:${string}:${string}`;

function makeMark(action: TxKind, txId: string, phase: string): Mark {
  return `tx:${action}:${txId}:${phase}` as Mark;
}

export function markTxStart(action: TxKind, txId: string) {
  if (typeof performance === 'undefined') return;
  try {
    performance.mark(makeMark(action, txId, 'start'));
  } catch {
    /* ignore */
  }
}

export function markTxPhase(
  action: TxKind,
  txId: string,
  phase: TxStatus | 'signed' | 'submitted',
) {
  if (typeof performance === 'undefined') return;
  try {
    const mark = makeMark(action, txId, phase);
    performance.mark(mark);
    const startMark = makeMark(action, txId, 'start');
    performance.measure(`${action}:${phase}`, startMark, mark);
  } catch {
    /* ignore */
  }
}

export function markTxComplete(
  action: TxKind,
  txId: string,
  outcome: 'confirmed' | 'failed' | 'reorged',
) {
  if (typeof performance === 'undefined') return;
  try {
    const startMark = makeMark(action, txId, 'start');
    const endMark = makeMark(action, txId, outcome);
    performance.mark(endMark);
    performance.measure(`${action}:total_duration`, startMark, endMark);
    const entries = performance.getEntriesByName(`${action}:total_duration`);
    const duration = entries[entries.length - 1]?.duration ?? 0;
    // Forward to Sentry as a metric (best-effort). Tags let us slice by
    // wallet type once we add wallet identification.
    emitSentryMetric(`tx.${action}.duration`, duration, { outcome });
  } catch {
    /* ignore */
  }
}

// IMPORTANT: we deliberately read Sentry off `window` instead of dynamic-
// importing `@sentry/nextjs`. Next/webpack statically traces dynamic imports
// even in client modules — that pulls the full `@sentry/node` + `@fastify/otel`
// graph (incl. OpenTelemetry instrumentation) into the client bundle and
// emits noisy "Critical dependency" warnings on every compile. The Sentry
// browser SDK installs itself on `window.Sentry` from `sentry.client.config.ts`.
type SentryClient = {
  metrics?: {
    distribution: (
      name: string,
      value: number,
      options?: { unit?: string; tags?: Record<string, string> },
    ) => void;
  };
  captureMessage?: (msg: string, opts?: Record<string, unknown>) => void;
};

function getClientSentry(): SentryClient | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { Sentry?: SentryClient; __SENTRY__?: { hub?: SentryClient } };
  return w.Sentry ?? w.__SENTRY__?.hub ?? null;
}

function emitSentryMetric(name: string, value: number, tags: Record<string, string>) {
  const Sentry = getClientSentry();
  if (!Sentry) return;
  try {
    if (Sentry.metrics?.distribution) {
      Sentry.metrics.distribution(name, value, { unit: 'millisecond', tags });
    } else if (Sentry.captureMessage) {
      Sentry.captureMessage(`metric ${name}=${value}`, { level: 'info', tags });
    }
  } catch {
    /* swallow */
  }
}

/**
 * Web Vitals — reports CLS, LCP, INP, FCP, TTFB to Sentry. Wire into the
 * client providers component so it runs once per session.
 */
export function reportWebVitals(): void {
  if (typeof window === 'undefined') return;
  void (async () => {
    try {
      const wv = await import('web-vitals');
      const handler = (metric: { name: string; value: number; id: string }) => {
        const Sentry = getClientSentry();
        if (Sentry?.metrics?.distribution) {
          Sentry.metrics.distribution(`webvital.${metric.name.toLowerCase()}`, metric.value, {
            unit: metric.name === 'CLS' ? 'none' : 'millisecond',
          });
        }
        if (process.env.NODE_ENV !== 'production') {
          console.debug(`[web-vitals] ${metric.name}=${metric.value}`);
        }
      };
      wv.onCLS(handler);
      wv.onLCP(handler);
      wv.onINP(handler);
      wv.onFCP(handler);
      wv.onTTFB(handler);
    } catch {
      /* web-vitals missing — silent */
    }
  })();
}
