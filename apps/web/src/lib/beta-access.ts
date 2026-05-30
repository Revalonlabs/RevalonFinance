const STORAGE_KEY = 'revalon_beta_access_token';

export function getBetaAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(STORAGE_KEY);
}

export function setBetaAccessToken(token: string) {
  localStorage.setItem(STORAGE_KEY, token);
}

export function clearBetaAccessToken() {
  localStorage.removeItem(STORAGE_KEY);
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem('revalon_beta_verified_token');
    sessionStorage.removeItem('revalon_beta_verified_wallet');
  }
}

export function isBetaGateEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BETA_GATE_DISABLED !== '1';
}
