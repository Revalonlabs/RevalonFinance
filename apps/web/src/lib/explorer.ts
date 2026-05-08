// Chain-aware Polygonscan URL helpers.
//
// We pick the explorer based on NEXT_PUBLIC_CHAIN_ID so a future mainnet flip
// flips every link in the app (faucet, earn, borrow, loan detail) at once.

const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? '80002');

const EXPLORERS: Record<number, string> = {
  137: 'https://polygonscan.com',
  80002: 'https://amoy.polygonscan.com',
};

export function explorerBase(): string {
  return EXPLORERS[CHAIN_ID] ?? EXPLORERS[80002];
}

export function txUrl(hash: string): string {
  return `${explorerBase()}/tx/${hash}`;
}

export function addressUrl(address: string): string {
  return `${explorerBase()}/address/${address}`;
}

export function shortHash(hash: string, prefix = 8, suffix = 6): string {
  if (!hash || hash.length < prefix + suffix + 2) return hash;
  return `${hash.slice(0, prefix)}…${hash.slice(-suffix)}`;
}
