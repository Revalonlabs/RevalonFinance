'use client';

import { useLayoutEffect, useState } from 'react';

export type ThemePreference = 'dark' | 'light';

const STORAGE_KEY = 'revalon-theme';

export function useThemePreference() {
  /** Matches server output; `useLayoutEffect` syncs from localStorage before paint. */
  const [theme, setTheme] = useState<ThemePreference>('light');

  useLayoutEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    const resolved: ThemePreference = stored === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', resolved);
    queueMicrotask(() => {
      setTheme(resolved);
    });
  }, []);

  const updateTheme = (next: ThemePreference) => {
    setTheme(next);
    window.localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.setAttribute('data-theme', next);
  };

  return { theme, setTheme: updateTheme };
}
