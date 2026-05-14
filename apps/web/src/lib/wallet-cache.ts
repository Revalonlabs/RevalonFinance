/** Last confirmed EVM address — drives speculative portfolio prefetch before Privy is ready. */
export const LAST_WALLET_ADDRESS_KEY = 'revalon.lastWalletAddress';

const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

export function normalizeWalletAddress(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  const t = raw.trim().toLowerCase();
  return ADDR_RE.test(t) ? t : undefined;
}

export function readCachedWalletAddress(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  return normalizeWalletAddress(window.localStorage.getItem(LAST_WALLET_ADDRESS_KEY));
}

export function writeCachedWalletAddress(address: string | undefined) {
  if (typeof window === 'undefined') return;
  if (address) {
    window.localStorage.setItem(LAST_WALLET_ADDRESS_KEY, address.toLowerCase());
  } else {
    window.localStorage.removeItem(LAST_WALLET_ADDRESS_KEY);
  }
}
