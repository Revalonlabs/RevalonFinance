'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

/**
 * SPA route changes for GA4. The layout snippet records the initial page view on full load.
 * Next.js soft navigations (e.g. / → /markets → /arbitrage) fire here so every path counts.
 */

export function Ga4RouteChangeTracker({ measurementId }: { measurementId: string }) {
  const pathname = usePathname();
  const previousPathRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!measurementId || typeof window.gtag !== 'function') return;

    const path = pathname ?? '/';

    if (previousPathRef.current === undefined) {
      previousPathRef.current = path;
      return;
    }

    if (previousPathRef.current === path) return;

    previousPathRef.current = path;

    window.gtag('config', measurementId, {
      page_path: path,
      page_location:
        typeof window.location?.href === 'string'
          ? window.location.href
          : `${window.location?.origin}${path}`,
    });
  }, [pathname, measurementId]);

  return null;
}
