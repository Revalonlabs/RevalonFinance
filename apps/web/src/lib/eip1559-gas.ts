import type { PublicClient } from 'viem';

function bigIntMax(...xs: bigint[]): bigint {
  return xs.reduce((a, b) => (a > b ? a : b));
}

/**
 * EIP-1559 caps for writeContract. Polygon Amoy has rejected txs when the wallet’s
 * estimated priority tip sat just under the block builder’s floor (~25 gwei in the wild).
 */
export async function eip1559GasOverrides(client: PublicClient): Promise<{
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}> {
  const chainId = client.chain?.id ?? (await client.getChainId());
  const floorTip =
    chainId === 80002 ? 32n * 10n ** 9n : chainId === 137 ? 25n * 10n ** 9n : 1n * 10n ** 9n;

  let est: Awaited<ReturnType<PublicClient['estimateFeesPerGas']>> | undefined;
  try {
    est = await client.estimateFeesPerGas();
  } catch {
    est = undefined;
  }

  const maxPriorityFeePerGas = bigIntMax(est?.maxPriorityFeePerGas ?? 0n, floorTip);
  const headroom = chainId === 80002 ? 200n * 10n ** 9n : 80n * 10n ** 9n;
  const maxFeePerGas = bigIntMax(
    est?.maxFeePerGas ?? 0n,
    maxPriorityFeePerGas + headroom,
    maxPriorityFeePerGas * 3n,
  );

  return { maxFeePerGas, maxPriorityFeePerGas };
}
