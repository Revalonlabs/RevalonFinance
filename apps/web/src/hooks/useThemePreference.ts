'use client';

import { useLayoutEffect, useState } from 'react';
import { THEME_STORAGE_KEY, writeThemeCookieClient } from '@/lib/theme-cookie';

export type ThemePreference = 'dark' | 'light';

export function useThemePreference() {
  /** Matches server output; `useLayoutEffect` syncs from localStorage before paint. */
  const [theme, setTheme] = useState<ThemePreference>('light');

  useLayoutEffect(() => {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    const resolved: ThemePreference = stored === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', resolved);
    writeThemeCookieClient(resolved);
    queueMicrotask(() => {
      setTheme(resolved);
    });
  }, []);

  const updateTheme = (next: ThemePreference) => {
    setTheme(next);
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    writeThemeCookieClient(next);
    document.documentElement.setAttribute('data-theme', next);
  };

  return { theme, setTheme: updateTheme };
}
