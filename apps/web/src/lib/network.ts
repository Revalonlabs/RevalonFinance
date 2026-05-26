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

/**
 * isTestnet — true when the configured chain is anything other than Polygon
 * mainnet. Used to gate testnet-only UI surfaces (e.g. the bad-debt
 * liquidation harness on /admin) so they never render in production.
 *
 * The Go API enforces the same gate server-side via `cfg.ChainID != 137`,
 * so a misconfigured client cannot bypass it — this helper exists only to
 * avoid rendering buttons that would 403.
 */
export function isTestnet(): boolean {
  return DEFAULT_CHAIN_ID !== 137;
}
