import type { ApyDataPoint, LenderPosition, PoolStats } from '@revalon/types';
import type { RevalonClient } from './client';

export function getPoolStats(client: RevalonClient) {
  return client.get<PoolStats>('/api/v1/pool/stats', { auth: false });
}

export function getApyHistory(
  client: RevalonClient,
  windowDays: number = 30,
) {
  return client.get<{ points: ApyDataPoint[] }>(
    `/api/v1/pool/apy-history?days=${windowDays}`,
    { auth: false },
  );
}

export function getLenderPosition(client: RevalonClient, address: string) {
  return client.get<LenderPosition>(
    `/api/v1/pool/position/${address.toLowerCase()}`,
  );
}

export function recordDepositSubmission(
  client: RevalonClient,
  body: { txHash: string; usdcAtomic: string },
) {
  return client.post<{ accepted: true }>(
    '/api/v1/pool/deposit-submission',
    body,
  );
}

export function recordWithdrawSubmission(
  client: RevalonClient,
  body: { txHash: string; rlUsdcAtomic: string },
) {
  return client.post<{ accepted: true }>(
    '/api/v1/pool/withdraw-submission',
    body,
  );
}
