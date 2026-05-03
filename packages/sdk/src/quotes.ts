import type { QuoteRequest, QuoteResponse } from '@revalon/types';
import type { RevalonClient } from './client';

export function createQuote(client: RevalonClient, body: QuoteRequest) {
  return client.post<QuoteResponse>('/api/v1/quotes', body);
}

export function getQuote(client: RevalonClient, quoteId: string) {
  return client.get<QuoteResponse>(`/api/v1/quotes/${quoteId}`);
}
