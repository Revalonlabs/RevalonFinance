import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { OfflineBanner } from '@/components/layout/OfflineBanner';

describe('OfflineBanner', () => {
  let originalDescriptor: PropertyDescriptor | undefined;
  let currentOnline = true;

  beforeEach(() => {
    originalDescriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    currentOnline = true;
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      get: () => currentOnline,
    });
  });

  afterEach(() => {
    if (originalDescriptor) Object.defineProperty(navigator, 'onLine', originalDescriptor);
  });

  it('renders nothing when online', () => {
    render(<OfflineBanner />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('renders an assertive alert when offline', () => {
    currentOnline = false;
    render(<OfflineBanner />);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    const alert = screen.getByRole('alert');
    expect(alert).toBeInTheDocument();
    expect(alert.getAttribute('aria-live')).toBe('assertive');
    expect(alert).toHaveTextContent(/offline/i);
  });

  it('hides the banner when connection is restored', async () => {
    currentOnline = false;
    render(<OfflineBanner />);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    currentOnline = true;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    // framer-motion uses AnimatePresence — exit transition removes the node on
    // the next frame in jsdom. Allow the animation cycle to settle.
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });
  });
});
