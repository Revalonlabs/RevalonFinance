import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// Reset DOM between tests so we never leak state across specs.
afterEach(() => {
  cleanup();
});

// Polyfills next/navigation expects.
if (typeof window !== 'undefined') {
  // @ts-expect-error - test-only window patch
  window.matchMedia =
    window.matchMedia ??
    ((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));
}
