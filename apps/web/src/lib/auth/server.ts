/**
 * Server-side Privy token resolution.
 *
 * Server Actions and RSC pages need access to the user's Privy JWT to call
 * the Go API on their behalf. Privy's server SDK normally reads the token
 * from a `privy-id-token` cookie set by the client SDK; here we accept BOTH
 * `privy-id-token` and a fallback `Authorization` header so the action
 * still works when the cookie hasn't been set yet (first-render races).
 *
 * Spec reference: §8 Forms (Server Action half).
 */

import { cookies, headers as nextHeaders } from 'next/headers';

const PRIVY_COOKIE_NAMES = ['privy-id-token', 'privy-token', 'privy-access-token'] as const;

/**
 * Returns the Privy access token visible to the server, or undefined.
 * Never throws.
 */
export async function getServerSidePrivyToken(): Promise<string | undefined> {
  try {
    const cookieStore = await cookies();
    for (const name of PRIVY_COOKIE_NAMES) {
      const v = cookieStore.get(name)?.value;
      if (v) return v;
    }
  } catch {
    /* cookies() may throw outside RSC — ignore */
  }
  try {
    const h = await nextHeaders();
    const auth = h.get('authorization');
    if (auth?.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7);
    }
  } catch {
    /* not in a request context */
  }
  return undefined;
}

/**
 * Returns the wallet-address cookie populated by the client at login.
 * Useful for RSC prefetch.
 */
export async function getServerSideWalletAddress(): Promise<string | undefined> {
  try {
    const cookieStore = await cookies();
    return (
      cookieStore.get('revalon-wallet-address')?.value ??
      cookieStore.get('wallet-address')?.value
    );
  } catch {
    return undefined;
  }
}
