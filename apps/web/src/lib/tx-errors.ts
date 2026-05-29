/**
 * Turn viem / wallet errors into short, user-facing copy (toasts, banners).
 * Avoid leaking long RPC blobs; keep actionable hints.
 */
import {
  classifyConnectionError,
  connectionMessage,
  looksLikeRawBlob,
  rawErrorMessage,
} from '@/lib/errors';

export function formatTransactionError(err: unknown): string {
  const raw = rawErrorMessage(err);
  const m = raw.toLowerCase();

  if (
    m.includes('user rejected') ||
    m.includes('user denied') ||
    m.includes('rejected the request')
  ) {
    return 'You cancelled the request in your wallet.';
  }

  // Network / RPC reachability (e.g. the mobile "HTTP request failed" against
  // the Privy RPC, or a flaky public node). Map to calm copy instead of the
  // raw viem dump. Checked before fee/revert because a transport failure can
  // wrap any inner message.
  const conn = classifyConnectionError(m);
  if (conn) return connectionMessage(conn, 'chain');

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

  if (m.includes('account') && (m.includes('not found') || m.includes('does not match'))) {
    return 'This transaction must be signed from a different wallet. Switch to the correct wallet in your wallet menu and try again.';
  }

  if (m.includes('chain') && (m.includes('mismatch') || m.includes('does not match'))) {
    return 'Your wallet is on the wrong network. Switch to Polygon Amoy and try again.';
  }

  if (
    m.includes('execution reverted') ||
    m.includes('reverted on chain') ||
    m.includes('transaction reverted')
  ) {
    return 'The contract rejected this transaction. The quote may have expired, already been used, or no longer matches your positions — request a new quote and try again.';
  }

  // Never surface a raw provider/RPC/stack dump (the old code truncated it to
  // 200 chars, which is exactly the unreadable mobile experience we're killing).
  if (looksLikeRawBlob(raw)) {
    return 'Something went wrong submitting the transaction. Please try again in a moment.';
  }

  return raw || 'Something went wrong submitting the transaction. Please try again.';
}
