import { DEFAULT_CHAIN_ID } from '@/lib/chains';

/** Human label for the configured app chain (from env). */
export function configuredChainLabel(): string {
  switch (DEFAULT_CHAIN_ID) {
    case 137:
      return 'Polygon mainnet';
    case 80002:
      return 'Polygon Amoy testnet';
    default:
      return `Chain ${DEFAULT_CHAIN_ID}`;
  }
}
