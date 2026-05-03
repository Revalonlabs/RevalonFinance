import type { PortfolioSnapshot } from '@revalon/types';
import type { RevalonClient } from './client';

export function getPortfolio(client: RevalonClient, address: string) {
  return client.get<PortfolioSnapshot>(
    `/api/v1/portfolio/${address.toLowerCase()}`,
    { auth: false },
  );
}

export function refreshPortfolio(client: RevalonClient, address: string) {
  return client.post<PortfolioSnapshot>(
    `/api/v1/portfolio/${address.toLowerCase()}/refresh`,
    {},
    { auth: false },
  );
}
