import type {
  FaucetClaimReceipt,
  FaucetMarketsResponse,
  FaucetStatus,
} from '@revalon/types';
import type { RevalonClient } from './client';

/**
 * Public — no auth required. Lists allowlisted Polymarket markets the user
 * can mint test positions for.
 */
export function listMarkets(client: RevalonClient) {
  return client.get<FaucetMarketsResponse>('/api/v1/faucet/markets', {
    auth: false,
  });
}

/**
 * Public — returns balances + cooldown for `address`. Safe to call before the
 * user signs in (we still want to show the right CTA).
 */
export function getStatus(client: RevalonClient, address: string) {
  return client.get<FaucetStatus>(
    `/api/v1/faucet/status/${address.toLowerCase()}`,
    { auth: false },
  );
}

/**
 * Privy-auth required. Triggers the backend to mint pUSD + USDC and drip POL.
 * The CTF position mint runs separately on the frontend with the user's
 * signer (using the POL we just dripped).
 */
export function claim(client: RevalonClient, address: string) {
  return client.post<FaucetClaimReceipt>('/api/v1/faucet/claim', {
    address: address.toLowerCase(),
  });
}
