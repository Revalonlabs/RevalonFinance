/**
 * Shared error humanization.
 *
 * The golden rule for a financial app: a user (or investor demo'ing the app)
 * must NEVER see a raw viem/RPC dump, a JSON-RPC payload, a stack frame, or a
 * 200-char truncated provider blob. Every error surfaced in the UI — across
 * portfolio, borrow, earn, loans, faucet, settings, kalshi, deposit/withdraw —
 * is mapped to calm, short, actionable copy.
 *
 * `tx-errors.ts` (wallet/chain writes) and `api-errors.ts` (backend reads) both
 * build on the primitives here so the language stays consistent everywhere.
 */

/** Pull the most useful raw string out of any thrown value. */
export function rawErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message ?? '';
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const o = err as { shortMessage?: unknown; message?: unknown; details?: unknown };
    return String(o.shortMessage ?? o.message ?? o.details ?? '');
  }
  return '';
}

/** True when the browser reports itself offline (best-effort, SSR-safe). */
export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export type ConnectionErrorKind = 'offline' | 'timeout' | 'rpc' | 'network';

const TIMEOUT_HINTS = [
  'timeout',
  'timed out',
  'deadline exceeded',
  'etimedout',
  'request timed out',
];

// RPC / chain-node reachability. Includes Privy's hosted proxy host and viem's
// "unknown RPC error" wording so the mobile faucet failure maps cleanly.
const RPC_HINTS = [
  'an unknown rpc error',
  'rpc error',
  'json-rpc',
  'jsonrpc',
  'rpc.privy.systems',
  'rpc request failed', // viem "HttpRequestError" inside an RpcError wrap
  'failed to fetch chain',
];

// Generic transport / connectivity failures (fetch + websocket + DNS).
const NETWORK_HINTS = [
  'http request failed',
  'load failed', // Safari/WebKit fetch failure
  'failed to fetch', // Chrome fetch failure
  'fetch failed',
  'networkerror',
  'network error',
  'network request failed',
  'err_internet',
  'err_network',
  'err_connection',
  'err_name_not_resolved',
  'connection refused',
  'connection reset',
  'connection error',
  'socket hang up',
  'econnrefused',
  'econnreset',
  'enotfound',
  'net::',
];

/**
 * Classify a connection-style failure, or return null when the error is not a
 * transport/RPC problem. `rawLower` must be the lowercased raw message.
 */
export function classifyConnectionError(rawLower: string): ConnectionErrorKind | null {
  if (isOffline()) return 'offline';
  if (RPC_HINTS.some((h) => rawLower.includes(h))) return 'rpc';
  if (TIMEOUT_HINTS.some((h) => rawLower.includes(h))) return 'timeout';
  if (NETWORK_HINTS.some((h) => rawLower.includes(h))) return 'network';
  return null;
}

/**
 * Friendly copy for connection issues. `context` tweaks the wording: chain
 * writes blame the blockchain network, backend reads blame connectivity.
 */
export function connectionMessage(
  kind: ConnectionErrorKind,
  context: 'chain' | 'api' = 'api',
): string {
  switch (kind) {
    case 'offline':
      return 'You appear to be offline. Check your internet connection and try again.';
    case 'timeout':
      return context === 'chain'
        ? 'The network took too long to respond. Please wait a moment and try again.'
        : 'The request took too long. Please check your connection and try again.';
    case 'rpc':
      return 'The blockchain network is busy or temporarily unreachable. Please wait a moment and try again.';
    case 'network':
    default:
      return context === 'chain'
        ? "Couldn't reach the network right now. Please check your connection and try again."
        : "Couldn't reach Revalon right now. Please check your connection and try again.";
  }
}

// Markers that betray a raw provider/RPC/stack dump we must never render.
const BLOB_SIGNATURES = [
  'request arguments',
  'request body',
  'contract call:',
  'docs: http',
  'version: viem',
  'estimategas',
  'eth_gettransactioncount',
  'eth_sendtransaction',
  'eth_call',
  '"method"',
  'params:',
  'maxfeepergas:',
  'at <anonymous>',
  '\n    at ',
];

/**
 * True when a string looks like a raw technical dump rather than human copy —
 * either it carries a known provider/stack marker or it's simply too long to be
 * a curated sentence.
 */
export function looksLikeRawBlob(raw: string): boolean {
  if (!raw) return false;
  if (raw.length > 180) return true;
  const m = raw.toLowerCase();
  return BLOB_SIGNATURES.some((s) => m.includes(s));
}
