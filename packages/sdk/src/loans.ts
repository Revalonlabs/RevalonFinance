import type { Loan, RepayPreview } from '@revalon/types';
import type { RevalonClient } from './client';

export function listLoans(client: RevalonClient, borrower: string) {
  return client.get<{ loans: Loan[] }>(
    `/api/v1/loans?borrower=${borrower.toLowerCase()}`,
  );
}

export function getLoan(client: RevalonClient, loanId: string) {
  return client.get<Loan>(`/api/v1/loans/${loanId}`);
}

export function recordOpenSubmission(
  client: RevalonClient,
  body: { quoteId: string; txHash: string },
) {
  return client.post<{ accepted: true }>('/api/v1/loans/open-submissions', body);
}

export function getRepayPreview(client: RevalonClient, loanId: string) {
  return client.get<RepayPreview>(`/api/v1/loans/${loanId}/repay-preview`);
}

export function recordRepaySubmission(
  client: RevalonClient,
  loanId: string,
  body: { txHash: string },
) {
  return client.post<{ accepted: true }>(
    `/api/v1/loans/${loanId}/repay-submission`,
    body,
  );
}

export interface LoanDriftView {
  loanId: string;
  conditionId: string;
  alertLevel: 'none' | 'yellow' | 'orange' | 'red';
  priorAlertLevel: 'none' | 'yellow' | 'orange' | 'red';
  absoluteDriftBps: number;
  direction: string;
  velocityBpsPerHour: string;
  residualValuePct: string;
  volumeDecayPct: string;
  xplatformDeltaBps: number;
  baselineImpliedProb: string;
  currentImpliedProb: string;
  baselineResidualValueAtomic: number;
  currentResidualValueAtomic: number;
  lastCheckedAt: string;
  checkCount: number;
}

export function getLoanDrift(client: RevalonClient, loanId: string) {
  return client.get<{ states: LoanDriftView[] }>(
    `/api/v1/loans/${loanId}/drift`,
  );
}
