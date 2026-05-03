'use client';
import { RevalonClient } from '@revalon/sdk';

let cached: RevalonClient | null = null;

/**
 * Returns a singleton client.  Browser → empty baseUrl (next.config.mjs proxies
 * /api/v1/* to the Go service).  Server-side rendering can pass `baseUrl`
 * directly when needed.
 */
export function getClient(getToken?: () => Promise<string | undefined>): RevalonClient {
  if (cached) return cached;
  cached = new RevalonClient({
    baseUrl: '',
    getAccessToken: getToken,
  });
  return cached;
}

export function resetClient() {
  cached = null;
}
