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

export function markTxPhase(action: TxKind, txId: string, phase: TxStatus | 'signed' | 'submitted') {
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
    void emitSentryMetric(`tx.${action}.duration`, duration, { outcome });
  } catch {
    /* ignore */
  }
}

async function emitSentryMetric(
  name: string,
  value: number,
  tags: Record<string, string>,
) {
  try {
    const Sentry = await import('@sentry/nextjs').catch(() => null);
    if (!Sentry) return;
    // Newer Sentry SDKs expose metrics under `Sentry.metrics`. We feature-detect.
    // Older SDKs fall back to a custom event.
    const anySentry = Sentry as unknown as {
      metrics?: {
        distribution: (
          name: string,
          value: number,
          options?: { unit?: string; tags?: Record<string, string> },
        ) => void;
      };
      captureMessage?: (msg: string, opts?: Record<string, unknown>) => void;
    };
    if (anySentry.metrics?.distribution) {
      anySentry.metrics.distribution(name, value, { unit: 'millisecond', tags });
    } else if (anySentry.captureMessage) {
      anySentry.captureMessage(`metric ${name}=${value}`, { level: 'info', tags });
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
      const Sentry = await import('@sentry/nextjs').catch(() => null);
      type SentryWithMetrics = {
        metrics?: {
          distribution: (
            name: string,
            value: number,
            options?: { unit?: string },
          ) => void;
        };
      };
      const handler = (metric: { name: string; value: number; id: string }) => {
        const s = Sentry as SentryWithMetrics | null;
        if (s?.metrics?.distribution) {
          s.metrics.distribution(`webvital.${metric.name.toLowerCase()}`, metric.value, {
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
      /* missing dep or sentry — silent */
    }
  })();
}
