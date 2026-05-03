import type {
  KalshiHealthStatus,
  PortfolioSnapshot,
} from '@revalon/types';
import type { RevalonClient } from './client';

export function storeKalshiApiKey(
  client: RevalonClient,
  body: { address: string; apiKey: string; subAccountId?: string },
) {
  return client.post<{ apiKeyId: string }>('/api/v1/kalshi/api-key', body);
}

export function getKalshiPositions(client: RevalonClient, address: string) {
  return client.get<KalshiHealthStatus>(
    `/api/v1/kalshi/positions/${address.toLowerCase()}`,
  );
}

export function createKalshiSnapshot(
  client: RevalonClient,
  body: { address: string },
) {
  return client.post<PortfolioSnapshot>(
    '/api/v1/kalshi/portfolio-snapshot',
    body,
  );
}
