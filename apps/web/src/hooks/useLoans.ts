'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loans, Quotes } from '@revalon/sdk';
import type { QuoteRequest } from '@revalon/types';
import { getClient } from '@/lib/api';

export function useLoans(address: string | undefined) {
  return useQuery({
    queryKey: ['loans', address],
    enabled: !!address,
    queryFn: () => Loans.listLoans(getClient(), address!),
  });
}

export function useLoan(loanId: string | undefined) {
  return useQuery({
    queryKey: ['loan', loanId],
    enabled: !!loanId,
    queryFn: () => Loans.getLoan(getClient(), loanId!),
  });
}

export function useRepayPreview(loanId: string | undefined) {
  return useQuery({
    queryKey: ['repay-preview', loanId],
    enabled: !!loanId,
    queryFn: () => Loans.getRepayPreview(getClient(), loanId!),
  });
}

export function useLoanDrift(loanId: string | undefined) {
  return useQuery({
    queryKey: ['loan-drift', loanId],
    enabled: !!loanId,
    queryFn: () => Loans.getLoanDrift(getClient(), loanId!),
    refetchInterval: 60_000, // drift monitor updates every 60s in fast mode
  });
}

export function useCreateQuote() {
  return useMutation({
    mutationFn: (req: QuoteRequest) => Quotes.createQuote(getClient(), req),
  });
}

export function useRecordOpenSubmission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { quoteId: string; txHash: string }) =>
      Loans.recordOpenSubmission(getClient(), body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['loans'] }),
  });
}

export function useRecordRepaySubmission() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { loanId: string; txHash: string }) =>
      Loans.recordRepaySubmission(getClient(), vars.loanId, { txHash: vars.txHash }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['loan', vars.loanId] });
    },
  });
}
