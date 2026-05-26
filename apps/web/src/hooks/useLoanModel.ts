'use client';

/**
 * Model-aware variants of useLoan / useLoans / usePool that return
 * domain entities instead of raw DTOs. Components import these and
 * never reach for string-typed atomic amounts again.
 *
 * Spec reference: §6 Domain Models — "hooks return models, not raw DTOs".
 */

import { usePrivy } from '@privy-io/react-auth';
import { useQuery } from '@tanstack/react-query';

import { Loans, Pool, Portfolio as PortfolioSdk } from '@revalon/sdk';
import type {
  LenderPosition,
  Loan,
  LoanListResponse,
  PoolStats,
  PortfolioSnapshot,
} from '@revalon/types';

import { getClient } from '@/lib/api';
import { LenderPositionModel, LoanModel, PoolModel, PortfolioModel } from '@/lib/models';

import { useHasUsableAccessToken } from './usePrivyAccessToken';

export function useLoanModel(loanId: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery<Loan, Error, LoanModel | undefined>({
    queryKey: ['loan', loanId],
    enabled: !!loanId && authenticated && hasToken,
    queryFn: () => Loans.getLoan(getClient(), loanId!),
    select: (dto) => (dto ? new LoanModel(dto) : undefined),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useLoansModel(address: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery<LoanListResponse, Error, LoanModel[]>({
    queryKey: ['loans', address],
    enabled: !!address && authenticated && hasToken,
    queryFn: () => Loans.listLoans(getClient(), address!),
    select: (data) => (data?.loans ?? []).map((dto) => new LoanModel(dto)),
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function usePoolModel() {
  return useQuery<PoolStats, Error, PoolModel | undefined>({
    queryKey: ['pool-stats'],
    queryFn: () => Pool.getPoolStats(getClient()),
    select: (dto) => (dto ? new PoolModel(dto) : undefined),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

export function useLenderPositionModel(address: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery<LenderPosition, Error, LenderPositionModel | undefined>({
    queryKey: ['lender-position', address],
    enabled: !!address && authenticated && hasToken,
    queryFn: () => Pool.getLenderPosition(getClient(), address!),
    select: (dto) => (dto ? new LenderPositionModel(dto) : undefined),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

export function usePortfolioModel(address: string | undefined) {
  return useQuery<PortfolioSnapshot, Error, PortfolioModel | undefined>({
    queryKey: ['portfolio', address],
    enabled: !!address,
    queryFn: () => PortfolioSdk.getPortfolio(getClient(), address!),
    select: (dto) => (dto ? new PortfolioModel(dto) : undefined),
    staleTime: 60_000,
  });
}
