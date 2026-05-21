/**
 * Turn viem / wallet errors into short, user-facing copy (toasts, banners).
 * Avoid leaking long RPC blobs; keep actionable hints.
 */
export function formatTransactionError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err != null && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message)
          : '';

  const m = raw.toLowerCase();

  if (
    m.includes('user rejected') ||
    m.includes('user denied') ||
    m.includes('rejected the request')
  ) {
    return 'You cancelled the request in your wallet.';
  }

  if (
    m.includes('gas price below minimum') ||
    m.includes('gas tip cap') ||
    m.includes('maxpriorityfeepergas')
  ) {
    const minMatch = raw.match(/minimum needed (\d+)/i);
    const tipMatch = raw.match(/gas tip cap (\d+)/i);
    const minGwei = minMatch?.[1] ? Number(minMatch[1]) / 1e9 : undefined;
    const tipGwei = tipMatch?.[1] ? Number(tipMatch[1]) / 1e9 : undefined;
    const detail =
      minGwei != null && !Number.isNaN(minGwei)
        ? ` This network currently needs about ${minGwei.toFixed(0)} gwei priority fee or higher.`
        : ' Try again in a moment or raise the priority fee in your wallet (Advanced).';
    const tried =
      tipGwei != null && !Number.isNaN(tipGwei)
        ? ` Your wallet proposed ~${tipGwei.toFixed(1)} gwei.`
        : '';
    return `Transaction fee too low for the network right now.${tried}${detail}`;
  }

  if (m.includes('insufficient funds') || m.includes('insufficient balance')) {
    return 'Not enough native token (POL/MATIC) in this wallet to pay gas for this transaction.';
  }

  if (m.includes('nonce too low') || m.includes('replacement transaction')) {
    return 'A conflicting transaction is pending. Wait for it to confirm or speed up / cancel it in your wallet.';
  }

  if (m.includes('execution reverted')) {
    return 'The contract rejected this transaction. The quote may have expired, already been used, or no longer matches your positions — request a new quote and try again.';
  }

  if (raw.length > 220) {
    return `${raw.slice(0, 200)}…`;
  }

  return raw || 'Something went wrong submitting the transaction. Please try again.';
}
