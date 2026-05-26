import { fireEvent, render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { FinancialErrorBoundary } from '@/components/FinancialErrorBoundary';

function Boom({ throwOn }: { throwOn: { current: boolean } }) {
  if (throwOn.current) throw new Error('boom');
  return <span data-testid="ok">ok</span>;
}

describe('FinancialErrorBoundary', () => {
  let originalError: typeof console.error;
  beforeAll(() => {
    originalError = console.error;
    // React logs the caught error to console — silence it during tests so the
    // CI output stays readable, but verify the boundary still works.
    console.error = vi.fn();
  });
  afterAll(() => {
    console.error = originalError;
  });

  it('renders children when no error', () => {
    const throwOn = { current: false };
    render(
      <FinancialErrorBoundary context="test">
        <Boom throwOn={throwOn} />
      </FinancialErrorBoundary>,
    );
    expect(screen.getByTestId('ok')).toBeInTheDocument();
  });

  it('renders the recovery UI when a child throws', () => {
    const throwOn = { current: true };
    render(
      <FinancialErrorBoundary context="test">
        <Boom throwOn={throwOn} />
      </FinancialErrorBoundary>,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Something went wrong/i);
    expect(alert).toHaveTextContent(/funds are safe/i);
  });

  it('calls onError with the captured error', () => {
    const onError = vi.fn();
    const throwOn = { current: true };
    render(
      <FinancialErrorBoundary context="test" onError={onError}>
        <Boom throwOn={throwOn} />
      </FinancialErrorBoundary>,
    );
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect((onError.mock.calls[0][0] as Error).message).toBe('boom');
  });

  it('resets when the user clicks "Try again"', () => {
    const throwOn = { current: true };
    render(
      <FinancialErrorBoundary context="test">
        <Boom throwOn={throwOn} />
      </FinancialErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    // Flip the throwing branch so re-render succeeds.
    throwOn.current = false;
    fireEvent.click(screen.getByText(/try again/i));
    expect(screen.getByTestId('ok')).toBeInTheDocument();
  });

  it('uses a custom fallback when provided', () => {
    const throwOn = { current: true };
    render(
      <FinancialErrorBoundary
        context="test"
        fallback={(reset) => (
          <div role="alert">
            <span>Custom fallback</span>
            <button onClick={reset}>Reset</button>
          </div>
        )}
      >
        <Boom throwOn={throwOn} />
      </FinancialErrorBoundary>,
    );
    expect(screen.getByText('Custom fallback')).toBeInTheDocument();
  });
});
