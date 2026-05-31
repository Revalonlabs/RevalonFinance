/**
 * Longer refetch intervals in local dev to cut JSON-RPC proxy traffic.
 * Production values are unchanged.
 */
export function devPollIntervalMs(productionMs: number, developmentMs?: number): number {
  if (process.env.NODE_ENV !== 'development') {
    return productionMs;
  }
  return developmentMs ?? productionMs * 4;
}
