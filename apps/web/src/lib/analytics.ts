/**
 * Revalon Finance — Analytics
 *
 * Provides a single interface for:
 *   • Google Tag Manager (dataLayer pushes)
 *   • Google Analytics 4 (gtag events)
 *   • Contentsquare UXA — loaded in layout.tsx (Hotjar-class session tools under CS)
 *
 * All events flow through GTM, which routes to GA4 and any other
 * configured tag (e.g. Meta Pixel, Segment). Never call these functions
 * server-side — guard with `typeof window !== 'undefined'`.
 */

declare global {
  interface Window {
    // dataLayer is already declared as Object[] by GTM typedefs; we extend it here
    gtag?: (...args: unknown[]) => void;
    hj: (...args: unknown[]) => void;
    _hjSettings: { hjid: number; hjsv: number };
    posthog?: {
      capture: (event: string, properties?: Record<string, unknown>) => void;
      identify: (distinctId: string, properties?: Record<string, unknown>) => void;
      reset: () => void;
    };
  }
}

// ─── Core push ────────────────────────────────────────────────────────────────

function push(event: string, params?: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dl = ((window as any).dataLayer = (window as any).dataLayer || []) as object[];
  dl.push({ event, ...params });
  if (typeof window.gtag === 'function') {
    window.gtag('event', event, params);
  }
  if (window.posthog && typeof window.posthog.capture === 'function') {
    window.posthog.capture(event, params);
  }
}

// ─── Typed event catalogue ────────────────────────────────────────────────────
// Every user-visible action worth measuring for the investor deck lives here.

export const track = {
  /**
   * Auth funnel
   */
  walletConnected(walletType: 'privy_email' | 'privy_wallet' | 'injected' | string) {
    push('wallet_connected', { wallet_type: walletType });
  },
  identifyWallet(address: string) {
    if (typeof window === 'undefined' || !window.posthog) return;
    window.posthog.identify(address.toLowerCase(), {
      wallet_address: address.toLowerCase(),
      network: 'polygon_amoy',
      beta_tier: 'private',
    });
  },
  walletDisconnected() {
    push('wallet_disconnected');
    if (
      typeof window !== 'undefined' &&
      window.posthog &&
      typeof window.posthog.reset === 'function'
    ) {
      window.posthog.reset();
    }
  },

  /**
   * Borrow funnel — investor KPIs: conversion rate, avg principal, term mix
   */
  portfolioViewed(address: string) {
    push('portfolio_viewed', { wallet_prefix: address.slice(0, 10) });
  },
  portfolioRefreshed() {
    push('portfolio_refreshed');
  },
  quoteRequested(params: { principalUsdc: string; termDays: number; settlementAsset: string }) {
    push('quote_requested', {
      principal_usdc: params.principalUsdc,
      term_days: params.termDays,
      settlement_asset: params.settlementAsset,
    });
  },
  quoteReceived(params: { quoteId: string; feeUsdc: string; policyVersion: number }) {
    push('quote_received', {
      quote_id: params.quoteId,
      fee_usdc: params.feeUsdc,
      policy_version: params.policyVersion,
    });
  },
  loanSubmitted(params: { quoteId: string; principalUsdc: string; txHash: string }) {
    push('loan_submitted', {
      quote_id: params.quoteId,
      principal_usdc: params.principalUsdc,
      tx_hash: params.txHash,
    });
    push('loan_opened', {
      quote_id: params.quoteId,
      principal_usdc: params.principalUsdc,
      tx_hash: params.txHash,
    });
  },
  loanRepaid(params: { loanId: string; principalUsdc: string; daysHeld?: number }) {
    push('loan_repaid', {
      loan_id: params.loanId,
      principal_usdc: params.principalUsdc,
      days_held: params.daysHeld ?? 0,
    });
  },

  /**
   * Earn funnel — investor KPIs: total lender TVL, deposit size, # lenders
   */
  earnPageViewed() {
    push('earn_page_viewed');
  },
  depositInitiated(params: { amountUsdc: string }) {
    push('deposit_initiated', { amount_usdc: params.amountUsdc });
  },
  depositSubmitted(params: { amountUsdc: string; txHash: string }) {
    push('deposit_submitted', { amount_usdc: params.amountUsdc, tx_hash: params.txHash });
    push('deposit_made', { amount_usdc: params.amountUsdc, tx_hash: params.txHash });
  },
  withdrawalRequested(params: { amountUsdc: string }) {
    push('withdrawal_requested', { amount_usdc: params.amountUsdc });
  },
  withdrawalSubmitted(params: { amountRlUsdc: string; txHash: string }) {
    push('withdrawal_submitted', { amount_rlusdc: params.amountRlUsdc, tx_hash: params.txHash });
    push('withdrawal_made', { amount_usdc: params.amountRlUsdc, tx_hash: params.txHash });
  },

  /**
   * Kalshi integration — indicator of cross-platform adoption
   */
  kalshiPageViewed() {
    push('kalshi_page_viewed');
  },
  kalshiApiKeySubmitted() {
    push('kalshi_api_key_submitted');
  },
  kalshiHealthChecked(params: { status: string; positionCount: number }) {
    push('kalshi_health_checked', {
      status: params.status,
      position_count: params.positionCount,
    });
  },

  /**
   * Error & friction tracking — CS UXA / GA funnels for friction diagnosis
   */
  errorShown(params: { page: string; code: string; message: string }) {
    push('error_shown', params);
  },

  /**
   * Faucet funnel — investor KPI: drop-off between landing and first claim.
   * Section 8.1 of the testnet execution plan calls this out explicitly.
   */
  faucetViewed(params: { wallet_prefix: string }) {
    push('faucet_viewed', params);
  },
  faucetClaimRequested(params: { wallet_prefix: string }) {
    push('faucet_claim_requested', params);
  },
  faucetClaimSucceeded(params: {
    wallet_prefix: string;
    positions_count: number;
    tx_count: number;
  }) {
    push('faucet_claim_succeeded', {
      wallet_prefix: params.wallet_prefix,
      positions_count: params.positions_count,
      tx_count: params.tx_count,
    });
  },
  faucetClaimFailed(params: { wallet_prefix: string; message: string }) {
    push('faucet_claim_failed', params);
  },
  faucetCtfMinted(params: { condition_id_prefix: string; tx_hash: string }) {
    push('faucet_ctf_minted', params);
  },

  /**
   * Admin / allowlist events — surface when admins seed conditions so we
   * can report market-onboarding velocity to investors.
   */
  marketAllowlisted(params: { source: string; condition_id_prefix: string }) {
    push('market_allowlisted', params);
  },
};

// ─── Legacy Hotjar `hj` API (optional — only if classic Hotjar snippet is also loaded) ───

export function hotjarIdentify(userId: string, traits?: Record<string, string | number | boolean>) {
  if (typeof window === 'undefined' || typeof window.hj !== 'function') return;
  window.hj('identify', userId, traits ?? {});
}
