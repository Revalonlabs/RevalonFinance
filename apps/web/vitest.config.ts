/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/**
 * Vitest config — pure component / unit tests.
 *
 * Playwright E2E specs live in apps/web/tests/e2e/ and are excluded here so
 * `pnpm --filter @revalon/web test` doesn't try to run them under jsdom.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@revalon/types': path.resolve(__dirname, '../../packages/types/src'),
      '@revalon/sdk': path.resolve(__dirname, '../../packages/sdk/src'),
      '@revalon/ui': path.resolve(__dirname, '../../packages/ui/src'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: [
      'src/**/*.{test,spec}.{ts,tsx}',
      'tests/unit/**/*.{test,spec}.{ts,tsx}',
      'tests/integration/**/*.{test,spec}.{ts,tsx}',
    ],
    exclude: ['tests/e2e/**', 'node_modules/**', '.next/**'],
    css: false,
  },
});
