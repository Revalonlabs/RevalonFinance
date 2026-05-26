import type {
  AuditEvent,
  LiquidationPlan,
  MarketAllowlistEntry,
  PortfolioSnapshot,
  SystemStatus,
} from '@revalon/types';
import type { RevalonClient } from './client';

export function getSystemStatus(client: RevalonClient) {
  return client.get<SystemStatus>('/api/v1/admin/system-status');
}

export function listMarkets(client: RevalonClient) {
  return client.get<{ markets: MarketAllowlistEntry[] }>('/api/v1/admin/markets');
}

export function upsertMarket(client: RevalonClient, body: MarketAllowlistEntry) {
  return client.post<MarketAllowlistEntry>('/api/v1/admin/markets', body);
}

export function listAuditEvents(client: RevalonClient, limit = 200) {
  return client.get<{ events: AuditEvent[] }>(`/api/v1/admin/audit-events?limit=${limit}`);
}

export function shadowAnalyse(
  client: RevalonClient,
  body: { address: string; source: 'polymarket' | 'kalshi' },
) {
  return client.post<PortfolioSnapshot>('/api/v1/admin/shadow-analyse', body);
}

export function listLiquidationPlans(client: RevalonClient, status?: string) {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return client.get<{ plans: LiquidationPlan[] }>(`/api/v1/admin/liquidations${q}`);
}

export function generateLiquidationPlan(client: RevalonClient, loanId: string) {
  return client.post<LiquidationPlan>(`/api/v1/loans/${loanId}/liquidation-plan`);
}

export function approveLiquidationPlan(client: RevalonClient, planId: string) {
  return client.post<LiquidationPlan>(`/api/v1/liquidations/${planId}/approve`);
}

export function executeLiquidationStep(client: RevalonClient, planId: string, stepNo: number) {
  return client.post<LiquidationPlan>(`/api/v1/liquidations/${planId}/steps/${stepNo}/execute`);
}

export function getLiquidationPlan(client: RevalonClient, planId: string) {
  return client.get<LiquidationPlan>(`/api/v1/liquidations/${planId}`);
}

export interface ActiveDriftAlert {
  loanId: string;
  conditionId: string;
  borrowerAddress: string;
  alertLevel: 'yellow' | 'orange' | 'red';
  triggerReasons: unknown;
  metricsSnapshot: unknown;
  createdAt: string;
}

export function listActiveDriftAlerts(client: RevalonClient) {
  return client.get<{ alerts: ActiveDriftAlert[] }>('/api/v1/admin/drift/active');
}

export interface CategoryUsage {
  Category: string;
  OutstandingAtomic: string;
  MaxPctBPS: number;
}

export function listCategoryUtilisation(client: RevalonClient) {
  return client.get<{ categories: Record<string, CategoryUsage> }>('/api/v1/admin/categories');
}

/**
 * ─────────  Testnet liquidation harness  ─────────
 *
 * These three endpoints drive the bad-debt liquidation lifecycle from the UI
 * on testnet only. The API refuses to run them when CHAIN_ID == 137 or when
 * KEEPER_PRIVATE_KEY is unset, returning {code: 'testnet_only'} or
 * {code: 'keeper_wallet_unset'} respectively.
 */

export interface TestnetSetGracePeriodResponse {
  txHash: string;
  seconds: number;
}

/**
 * Calls `RelayLoanManager.setGracePeriod(uint48 seconds)` via the API's
 * keeper hot wallet. The contract requires `0 < seconds <= 30 days`.
 */
export function testnetSetGracePeriod(client: RevalonClient, seconds: number) {
  return client.post<TestnetSetGracePeriodResponse>(
    '/api/v1/admin/testnet/set-grace-period',
    { seconds },
  );
}

export interface TestnetForceOverdueResponse {
  txHash: string;
  loanId: string;
}

/**
 * Calls `RelayLoanManager.markOverdue(bytes32 loanId)` via the keeper hot
 * wallet. The loan must already be past its maturityTs on-chain; otherwise
 * the tx reverts and the API surfaces the eth_call revert reason.
 */
export function testnetForceOverdue(client: RevalonClient, loanId: string) {
  return client.post<TestnetForceOverdueResponse>(
    '/api/v1/admin/testnet/force-overdue',
    { loanId },
  );
}

export interface TestnetExecutePlanRequest {
  loanId: string;
  /** Optional flat ops fee in atomic USDC. Default 500000 (0.50 USDC) on-chain. */
  opsFlatFeeAtomic?: string;
  /** Optional residual-sale fee in basis points. Default 500 (5%) on-chain. */
  opsResidualPctBps?: number;
}

export interface TestnetExecutePlanResponse {
  loanId: string;
  openPlanTxHash: string;
  finalizeTxHash: string;
}

/**
 * Calls `RelayLiquidationExecutor.openPlan(...)` then `.finalize(loanId)` in
 * a single request. Used for the bad-debt test path (YES-only collateral →
 * zero recovery → executor reports badDebt=true to closeLiquidated).
 *
 * Loan must be in state `liquidation_pending`; otherwise the API rejects
 * with 409 conflict before touching the chain.
 */
export function testnetExecutePlan(client: RevalonClient, body: TestnetExecutePlanRequest) {
  return client.post<TestnetExecutePlanResponse>('/api/v1/admin/testnet/execute-plan', body);
}
