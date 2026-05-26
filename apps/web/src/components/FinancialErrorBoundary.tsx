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
    void reportToSentry(error, this.props.context, info);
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
 * Best-effort Sentry capture. We dynamic-import so a missing Sentry SDK
 * (e.g. local dev without a DSN) doesn't take down the error boundary
 * itself. Any failure is swallowed — the boundary's job is to keep the app
 * alive, not to re-throw via the reporter.
 */
async function reportToSentry(error: Error, context: string | undefined, info: ErrorInfo) {
  try {
    const Sentry = await import('@sentry/nextjs');
    Sentry.captureException(error, {
      tags: { context: context ?? 'unknown' },
      extra: { componentStack: info.componentStack },
    });
  } catch {
    if (process.env.NODE_ENV !== 'production') {
      console.error('[FinancialErrorBoundary]', context, error);
    }
  }
}
