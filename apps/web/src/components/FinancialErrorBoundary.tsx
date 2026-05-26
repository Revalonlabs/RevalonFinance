'use client';

/**
 * FinancialErrorBoundary — wraps every major UI surface in a financial app.
 *
 * One unhandled render error in a loan card must not crash the entire page.
 * The boundary reports to Sentry (if configured), then renders a calm
 * recovery affordance: "Something went wrong loading this section. Your
 * funds are safe. Try again." We deliberately do NOT echo the raw error
 * message to users — these are domain components, the user-facing message
 * stays consistent so we never leak internal stack frames.
 *
 * Spec reference: §10 Error Boundary Strategy.
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Optional override for the recovery UI. */
  fallback?: ReactNode | ((reset: () => void, error: Error) => ReactNode);
  /** Sentry grouping key — e.g. "loans-table", "borrow-form", "repay-modal". */
  context?: string;
  /** Called after the error is captured. Use for analytics side-effects. */
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface State {
  error: Error | null;
}

export class FinancialErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportToSentry(error, this.props.context, info);
    this.props.onError?.(error, info);
  }

  private reset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      const { fallback } = this.props;
      if (typeof fallback === 'function') return fallback(this.reset, this.state.error);
      if (fallback !== undefined) return fallback;
      return (
        <div
          role="alert"
          className="rounded-lg border border-red-200/60 bg-red-50/60 p-4 text-sm dark:border-red-900/40 dark:bg-red-950/30"
        >
          <p className="mb-1 font-semibold text-red-700 dark:text-red-300">
            Something went wrong loading this section.
          </p>
          <p className="text-red-700/80 dark:text-red-300/80">
            This has been reported. Your funds are safe.{' '}
            <button
              type="button"
              onClick={this.reset}
              className="underline underline-offset-2 hover:text-red-900 dark:hover:text-red-100"
            >
              Try again
            </button>
            .
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Best-effort Sentry capture.
 *
 * IMPORTANT: error boundaries only run in the browser, so we MUST avoid a
 * static `await import('@sentry/nextjs')` here. Next/webpack statically
 * traces dynamic imports even in client components — that pulls the heavy
 * `@sentry/node` + `@fastify/otel` server graph into the client bundle and
 * triggers loud "Critical dependency" warnings. Instead we read the SDK off
 * the global Sentry hub that `sentry.client.config.ts` installs at boot,
 * with a `typeof window` guard to keep SSR safe.
 */
type SentryHub = {
  captureException: (
    e: unknown,
    ctx?: { tags?: Record<string, string>; extra?: Record<string, unknown> },
  ) => void;
};

function getClientSentry(): SentryHub | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { Sentry?: SentryHub; __SENTRY__?: { hub?: SentryHub } };
  if (w.Sentry?.captureException) return w.Sentry;
  if (w.__SENTRY__?.hub?.captureException) return w.__SENTRY__.hub;
  return null;
}

function reportToSentry(error: Error, context: string | undefined, info: ErrorInfo) {
  const Sentry = getClientSentry();
  if (Sentry) {
    try {
      Sentry.captureException(error, {
        tags: { context: context ?? 'unknown' },
        extra: { componentStack: info.componentStack ?? '' },
      });
      return;
    } catch {
      /* fall through to console */
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    console.error('[FinancialErrorBoundary]', context, error);
  }
}
