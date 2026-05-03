'use client';
import { RevalonClient } from '@revalon/sdk';

let cached: RevalonClient | null = null;
let tokenGetter: (() => Promise<string | undefined>) | undefined;

/**
 * Returns a singleton client.  Browser → empty baseUrl (next.config.mjs proxies
 * /api/v1/* to the Go service).  Server-side rendering can pass `baseUrl`
 * directly when needed.
 */
export function getClient(getToken?: () => Promise<string | undefined>): RevalonClient {
  // Important: hooks may call getClient() before Privy has initialized.
  // Keep a mutable token provider so the singleton can start unauthenticated
  // and begin attaching Authorization headers as soon as auth is ready.
  if (getToken) tokenGetter = getToken;
  if (cached) return cached;
  cached = new RevalonClient({
    baseUrl: '',
    getAccessToken: async () => (tokenGetter ? tokenGetter() : undefined),
  });
  return cached;
}

export function resetClient() {
  cached = null;
  tokenGetter = undefined;
}
