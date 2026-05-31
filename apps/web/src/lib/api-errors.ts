import { RevalonAPIError } from '@revalon/sdk';

import {
  classifyConnectionError,
  connectionMessage,
  looksLikeRawBlob,
  rawErrorMessage,
} from '@/lib/errors';

export function toUserMessage(err: unknown): string {
  if (err instanceof RevalonAPIError) {
    switch (err.code) {
      case 'unauthorized':
        return 'Please sign in again and retry.';
      case 'forbidden':
        return 'Your wallet is not allowed to perform this action.';
      case 'rate_limited':
        return 'Too many requests right now. Please wait a moment and try again.';
      case 'invalid_beta_token':
        return 'Your beta session expired. Sign in with the wallet you used before — access restores automatically.';
      case 'beta_not_allowlisted':
        return 'This wallet has not redeemed an invite yet. Enter your invite code below.';
      case 'borrower_not_allowlisted':
        return 'This wallet has not redeemed a beta invite yet. Connect the wallet you will borrow with, go to /beta, enter your invite code, then return here.';
      case 'redeem_failed':
        return 'Invite code could not be redeemed. Please verify the code and wallet, then try again.';
      case 'quote_failed':
        return 'Could not create a quote with the current inputs. Refresh portfolio and try again.';
      case 'quote_principal_too_low':
        return 'Minimum loan size is 100 USDC. Enter at least 100 USDC or mint more collateral on the faucet.';
      case 'quote_exceeds_borrow_base':
        return 'That amount exceeds your borrow base. Refresh portfolio and try a lower amount.';
      case 'quote_no_collateral':
        return 'No borrowable positions in your portfolio snapshot. Mint mock positions on the faucet, then refresh portfolio.';
      case 'quote_stale_snapshot':
        return 'Your portfolio snapshot is out of date. Refresh portfolio and try again.';
      case 'quote_invalid_term':
        return 'Loan term is outside the allowed range. Pick a term between 1 and 60 days.';
      case 'bad_json':
      case 'bad_request':
        return 'Some input values are invalid. Please review the form and try again.';
      case 'not_found':
        return 'Requested resource was not found.';
      case 'conflict':
      case 'bad_state':
        return 'This action is not available in the current state. Refresh and try again.';
      case 'testnet_only':
        return 'This action is available on testnet only.';
      case 'keeper_wallet_unset':
        return 'Admin keeper wallet is not configured on the server.';
      case 'internal':
        return 'Something went wrong on the server. Please try again shortly.';
      default:
        return looksLikeRawBlob(err.message)
          ? 'Request failed. Please try again.'
          : err.message || 'Request failed. Please try again.';
    }
  }

  // Offline / fetch / RPC failures — calm connectivity copy instead of
  // "Failed to fetch" / "Load failed" / raw provider text.
  const raw = rawErrorMessage(err);
  const conn = classifyConnectionError(raw.toLowerCase());
  if (conn) return connectionMessage(conn, 'api');

  // Curated short messages pass through; anything that smells like a raw
  // technical dump is replaced with a generic, safe fallback.
  if (raw && !looksLikeRawBlob(raw)) return raw;
  return 'Something went wrong. Please try again.';
}
