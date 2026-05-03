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
  return client.get<{ markets: MarketAllowlistEntry[] }>(
    '/api/v1/admin/markets',
  );
}

export function upsertMarket(
  client: RevalonClient,
  body: MarketAllowlistEntry,
) {
  return client.post<MarketAllowlistEntry>('/api/v1/admin/markets', body);
}

export function listAuditEvents(client: RevalonClient, limit = 200) {
  return client.get<{ events: AuditEvent[] }>(
    `/api/v1/admin/audit-events?limit=${limit}`,
  );
}

export function shadowAnalyse(
  client: RevalonClient,
  body: { address: string; source: 'polymarket' | 'kalshi' },
) {
  return client.post<PortfolioSnapshot>(
    '/api/v1/admin/shadow-analyse',
    body,
  );
}

export function listLiquidationPlans(client: RevalonClient, status?: string) {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return client.get<{ plans: LiquidationPlan[] }>(
    `/api/v1/admin/liquidations${q}`,
  );
}

export function generateLiquidationPlan(client: RevalonClient, loanId: string) {
  return client.post<LiquidationPlan>(
    `/api/v1/loans/${loanId}/liquidation-plan`,
  );
}

export function approveLiquidationPlan(client: RevalonClient, planId: string) {
  return client.post<LiquidationPlan>(
    `/api/v1/liquidations/${planId}/approve`,
  );
}

export function executeLiquidationStep(
  client: RevalonClient,
  planId: string,
  stepNo: number,
) {
  return client.post<LiquidationPlan>(
    `/api/v1/liquidations/${planId}/steps/${stepNo}/execute`,
  );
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
  return client.get<{ alerts: ActiveDriftAlert[] }>(
    '/api/v1/admin/drift/active',
  );
}

export interface CategoryUsage {
  Category: string;
  OutstandingAtomic: string;
  MaxPctBPS: number;
}

export function listCategoryUtilisation(client: RevalonClient) {
  return client.get<{ categories: Record<string, CategoryUsage> }>(
    '/api/v1/admin/categories',
  );
}
