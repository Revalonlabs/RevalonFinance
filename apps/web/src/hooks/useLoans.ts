'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { usePublicClient } from 'wagmi';
import { Loans, Quotes } from '@revalon/sdk';
import type {
  Loan,
  LoanListResponse,
  QuoteRequest,
  QuoteResponse,
  RepayPreview,
} from '@revalon/types';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';
import { isE2eBypassAuth } from '@/lib/e2e';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';
import { useEnsureSigner } from '@/hooks/useEnsureSigner';
import { track } from '@/lib/analytics';
import { useTxFlow, type TxStep } from '@/lib/tx/useTxFlow';
import { assertQuoteValidForOpen } from '@/lib/loan-open-errors';
import {
  clearLoanSettling,
  markLoanSettling,
  useAnyLoanSettling,
  useIsLoanSettling,
} from '@/lib/loan-settle-tracker';

/**
 * useLoans — list a borrower's loans. After the RealtimeProvider lands the
 * cache is push-updated on every LoanOpened/LoanRepaid/LoanOverdue/
 * LoanClosed event, so we drop the steady-state poll to a long fallback
 * interval. While a tx is settling (user just pressed Repay) we keep a
 * 3s poll so the reconciler-vs-SSE race never leaves the UI stale.
 */
export function useLoans(address: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  const settlingAny = useAnyLoanSettling();
  return useQuery({
    queryKey: ['loans', address],
    enabled: !!address && authenticated && hasToken,
    queryFn: () => Loans.listLoans(getClient(), address!),
    select: (data: LoanListResponse): LoanListResponse => ({
      ...data,
      loans: data.loans ?? [],
      pendingOpens: data.pendingOpens ?? [],
    }),
    staleTime: 30_000,
    refetchInterval: (query) => {
      const pending = query.state.data?.pendingOpens?.length ?? 0;
      if (settlingAny) return 3_000;
      // pendingOpens still gets a fast poll — the chain event hasn't fired
      // yet so SSE can't push it. Once the reconciler indexes it, the
      // pendingOpens shrinks to 0 and we fall back to the long interval.
      if (pending > 0) return 5_000;
      return false; // push-driven via RealtimeProvider
    },
    // Freshness is driven by SSE + the explicit settling poll above. Window
    // focus refetches just add a network roundtrip per nav without changing
    // what the user sees.
  });
}

export function useLoan(loanId: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  const authOk = isE2eBypassAuth() || (authenticated && hasToken);
  // Detail page polls at 2s while a repay (or other state transition) is
  // settling. Once the API returns `closed_*` we clear the settling flag
  // and the query falls back to "no auto refetch".
  const settling = useIsLoanSettling(loanId);
  return useQuery({
    queryKey: ['loan', loanId],
    enabled: !!loanId && authOk,
    queryFn: () => Loans.getLoan(getClient(), loanId!),
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      // Settled? Auto-clear so we don't poll forever on a closed loan.
      if (settling && state && state.startsWith('closed_') && loanId) {
        clearLoanSettling(loanId);
        return false;
      }
      if (settling) return 2_000;
      // Newly minted loans (pending → active transition) also benefit
      // from a brisk poll until the reconciler materialises the row.
      if (state === 'pending') return 4_000;
      return false;
    },
  });
}

export function useRepayPreview(loanId: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  const authOk = isE2eBypassAuth() || (authenticated && hasToken);
  const settling = useIsLoanSettling(loanId);
  return useQuery({
    queryKey: ['repay-preview', loanId],
    enabled: !!loanId && authOk,
    queryFn: () => Loans.getRepayPreview(getClient(), loanId!),
    refetchInterval: settling ? 2_000 : false,
  });
}

export function useLoanDrift(loanId: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['loan-drift', loanId],
    enabled: !!loanId && authenticated && hasToken,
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

const LOAN_MANAGER_ADDRESS = (process.env.NEXT_PUBLIC_LOAN_MANAGER_ADDRESS ??
  '0xA65FB0a758251f0783180Aa374f0744Ccb92D1c9') as `0x${string}`;
const VAULT_ADDRESS = (process.env.NEXT_PUBLIC_VAULT_ADDRESS ??
  '0x4D2E40f01F9cc82C622f42A4913D492A40d17eEE') as `0x${string}`;
const CTF_ADDRESS = (process.env.NEXT_PUBLIC_CTF_CONTRACT_ADDRESS ??
  '0x22A41bBc9DBE12D8867692eCc9630FF38C10BB63') as `0x${string}`;

/** Refresh a quote when TTL is almost gone (common on mobile approval flows). */
async function maybeRefreshQuote(
  quote: QuoteResponse,
  snapshotId: string | undefined,
): Promise<QuoteResponse> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (quote.expiresAt - nowSec >= 120 || !snapshotId) return quote;
  return Quotes.createQuote(getClient(), {
    borrowerAddress: quote.borrower,
    snapshotId,
    principalAtomic: quote.principalAtomic,
    maturityTs: quote.maturityTs,
  });
}

const erc1155ApprovalAbi = [
  {
    type: 'function',
    name: 'isApprovedForAll',
    stateMutability: 'view',
    inputs: [
      { name: 'account', type: 'address' },
      { name: 'operator', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'setApprovalForAll',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'operator', type: 'address' },
      { name: 'approved', type: 'bool' },
    ],
    outputs: [],
  },
] as const;

const loanManagerOpenAbi = [
  {
    type: 'function',
    name: 'openLoan',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'q',
        type: 'tuple',
        components: [
          { name: 'borrower', type: 'address' },
          { name: 'principal', type: 'uint256' },
          { name: 'fee', type: 'uint256' },
          { name: 'debtAtMaturity', type: 'uint256' },
          { name: 'maturityTs', type: 'uint64' },
          { name: 'expiresAt', type: 'uint64' },
          { name: 'collateralHash', type: 'bytes32' },
          { name: 'policyVersion', type: 'uint64' },
          { name: 'nonce', type: 'bytes32' },
          { name: 'settlementAsset', type: 'address' },
        ],
      },
      { name: 'signature', type: 'bytes' },
      {
        name: 'bundle',
        type: 'tuple[]',
        components: [
          { name: 'tokenId', type: 'uint256' },
          { name: 'amount', type: 'uint256' },
        ],
      },
    ],
    outputs: [{ name: 'loanId', type: 'bytes32' }],
  },
] as const;

/**
 * Submits a signed quote on-chain. Two transactions are required:
 *
 *   1. CTF.setApprovalForAll(VAULT, true) — only if not already approved.
 *      RelayVault.pullCollateral calls IERC1155.safeBatchTransferFrom under the
 *      hood, so the borrower must authorise the vault as an ERC-1155 operator.
 *   2. RelayLoanManager.openLoan(quote, signature, bundle) — runs the 7
 *      on-chain guards, pulls collateral, mints the loan, disburses pUSD.
 *
 * Returns the openLoan tx hash (the second one). Records the submission with
 * the API so the reconciler can match the LoanOpened event to the quoteId.
 */
export function useOpenLoan(target?: string) {
  const publicClient = usePublicClient();
  const txFlow = useTxFlow();
  const ensureSigner = useEnsureSigner(target);

  const mutation = useMutation({
    mutationFn: async (vars: { quote: QuoteResponse; borrower: string; snapshotId?: string }) => {
      let { quote } = vars;
      const { borrower, snapshotId } = vars;
      if (!publicClient) throw new Error('No RPC client. Reconnect your wallet and retry.');

      if (borrower.toLowerCase() !== quote.borrower.toLowerCase()) {
        throw new Error(
          'This quote was issued to a different wallet. Sign in with the wallet shown in the quote and try again.',
        );
      }

      quote = await maybeRefreshQuote(quote, snapshotId);
      assertQuoteValidForOpen(quote);

      const borrowerAddr = borrower as `0x${string}`;
      const isApproved = (await publicClient.readContract({
        address: CTF_ADDRESS,
        abi: erc1155ApprovalAbi,
        functionName: 'isApprovedForAll',
        args: [borrowerAddr, VAULT_ADDRESS],
      })) as boolean;

      const bundle = quote.bundle.map((leg) => ({
        tokenId: BigInt(leg.tokenId),
        amount: BigInt(leg.amount),
      }));

      const onChainQuote = {
        borrower: quote.borrower as `0x${string}`,
        principal: BigInt(quote.principalAtomic),
        fee: BigInt(quote.feeAtomic),
        debtAtMaturity: BigInt(quote.debtAtMaturityAtomic),
        maturityTs: BigInt(quote.maturityTs),
        expiresAt: BigInt(quote.expiresAt),
        collateralHash: quote.collateralHash as `0x${string}`,
        policyVersion: BigInt(quote.policyVersion),
        nonce: quote.nonce as `0x${string}`,
        settlementAsset: quote.settlementAsset as `0x${string}`,
      };

      const openLoanStep: TxStep = {
        label: 'Opening loan',
        build: () => ({
          address: LOAN_MANAGER_ADDRESS,
          abi: loanManagerOpenAbi,
          functionName: 'openLoan',
          args: [onChainQuote, quote.signatureHex as `0x${string}`, bundle] as const,
        }),
      };

      const shared = {
        signer: quote.borrower,
        invalidate: [['loans'], ['portfolio']] as QueryKey[],
      };

      // Step 1 (optional): vault ERC-1155 approval. On mobile this can take
      // 60–120s — long enough for the 5-minute quote TTL to expire before we
      // reach openLoan. Split the flow so we re-validate the quote after
      // approval confirms, instead of failing deep inside a multi-step tx.
      if (!isApproved) {
        await txFlow.execute({
          action: {
            kind: 'approve_erc1155',
            asset: CTF_ADDRESS,
            operator: VAULT_ADDRESS,
          },
          ...shared,
          steps: [
            {
              label: 'Approving vault for collateral',
              build: () => ({
                address: CTF_ADDRESS,
                abi: erc1155ApprovalAbi,
                functionName: 'setApprovalForAll',
                args: [VAULT_ADDRESS, true] as const,
              }),
            },
          ],
          failureMessage: { title: 'Could not approve collateral' },
        });
        quote = await maybeRefreshQuote(quote, snapshotId);
        assertQuoteValidForOpen(quote);
      }

      const hashes = await txFlow.execute({
        action: {
          kind: 'open_loan',
          quoteId: quote.quoteId,
          principalAtomic: quote.principalAtomic,
          borrower: quote.borrower,
        },
        ...shared,
        steps: [openLoanStep],
        onSuccess: async (txHashes) => {
          const txHash = txHashes[txHashes.length - 1]!;
          await Loans.recordOpenSubmission(getClient(), {
            quoteId: quote.quoteId,
            txHash,
          });
          track.loanSubmitted({
            quoteId: quote.quoteId,
            principalUsdc: quote.principalAtomic,
            txHash,
          });
        },
        successMessage: {
          title: 'Loan submitted on-chain',
          description: 'May take a few blocks to appear in Your loans.',
          announce: 'Loan submitted on-chain. Collateral locked in vault.',
        },
        failureMessage: { title: 'Could not open loan' },
      });

      return hashes[hashes.length - 1]!;
    },
  });

  return {
    ...mutation,
    isPending: mutation.isPending || txFlow.isPending,
    error: mutation.error ?? txFlow.error,
    signer: target ? ensureSigner : undefined,
  };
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

/* ─────────────────────────────────────────────────────────────────────────
 * useRepayLoan — full repay flow for the RepayLoanModal.
 *
 * Walks the borrower through:
 *   1. ERC20.approve(LoanManager, requiredAllowance) — only if allowance < debt
 *   2. RelayLoanManager.repayFullAndClose(loanId)
 *   3. POST /repay-submission so the reconciler advances faster than the next
 *      chain-poll cycle (~8s on Amoy).
 *
 * The hook is intentionally state-machine driven so the modal can render an
 * accurate step indicator: `step` will be `'approve' | 'repay' | 'recording'`
 * while in-flight, then `'done'` on success.
 * ───────────────────────────────────────────────────────────────────────── */

const erc20RepayAbi = [
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

const loanManagerRepayAbi = [
  {
    type: 'function',
    name: 'repayFullAndClose',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'loanId', type: 'bytes32' }],
    outputs: [],
  },
] as const;

export type RepayStep = 'idle' | 'approve' | 'repay' | 'recording' | 'done';

export interface UseRepayLoanResult {
  repay: () => Promise<string>;
  step: RepayStep;
  isPending: boolean;
  error: unknown;
  txHash?: string;
  /**
   * Wrong-wallet diagnostics for the RepayLoanModal. The hook resolves the
   * loan's required signer from the latest repay-preview so the UI can show
   * which Privy-linked wallet (MetaMask, embedded, etc.) needs to be active
   * before the user hits Repay.
   */
  signer: ReturnType<typeof useEnsureSigner>;
}

/**
 * `useRepayLoan` walks the borrower through approve → repay → record. The
 * wallet that signs both txs MUST be the loan's borrower address — the
 * LoanManager's `repayFullAndClose` reverts with `LM: !borrower` otherwise.
 *
 * Privy + wagmi default to whichever wallet PrivyWalletAligner marked active
 * for the session (typically `user.wallet.address`). For users with multiple
 * linked wallets (MetaMask + embedded, MetaMask + Rabby, etc.) that primary
 * is NOT necessarily the loan's borrower. `useEnsureSigner(preview.borrowerAddress)`
 * switches wagmi to the matching connected wallet before signing, or throws
 * a precise error the UI can surface as a "Switch to 0x… in MetaMask" hint.
 *
 * `previewBorrower` is supplied by the modal so the wrong-wallet banner can
 * render before the user clicks the CTA. The mutation re-validates against
 * the fresh on-chain preview at submit time to defend against stale state.
 */
export function useRepayLoan(
  loanId: string | undefined,
  previewBorrower?: string,
): UseRepayLoanResult {
  const qc = useQueryClient();
  const publicClient = usePublicClient();
  const txFlow = useTxFlow();
  const ensureSigner = useEnsureSigner(previewBorrower);
  const [step, setStep] = useState<RepayStep>('idle');

  const mutation = useMutation({
    mutationFn: async (): Promise<string> => {
      if (!loanId) throw new Error('useRepayLoan: loanId is required');
      if (!publicClient) throw new Error('No RPC client. Reconnect your wallet and retry.');

      setStep('idle');
      const preview = await Loans.getRepayPreview(getClient(), loanId);
      if (!preview.repayable) {
        throw new Error(preview.blockedReason || 'Loan is not repayable.');
      }

      const settlement = preview.settlementAsset as `0x${string}`;
      const loanManager = preview.loanManagerAddress as `0x${string}`;
      const required = BigInt(preview.requiredAllowanceAtomic);
      const borrower = preview.borrowerAddress ?? previewBorrower ?? '';

      const steps: TxStep[] = [];
      if (preview.needsApproval) {
        steps.push({
          label: 'Approving USDC',
          build: () => ({
            address: settlement,
            abi: erc20RepayAbi,
            functionName: 'approve',
            args: [loanManager, required] as const,
          }),
        });
      }
      steps.push({
        label: 'Repaying loan',
        build: () => ({
          address: loanManager,
          abi: loanManagerRepayAbi,
          functionName: 'repayFullAndClose',
          args: [loanId as `0x${string}`] as const,
        }),
      });

      const closedAt = Math.floor(Date.now() / 1000);

      const hashes = await txFlow.execute({
        action: {
          kind: 'repay_loan',
          loanId,
          borrower,
          outstandingDebtAtomic: preview.outstandingDebtAtomic,
        },
        signer: borrower,
        steps,
        onStepStart: (_i, label) => {
          if (label.includes('Approving')) setStep('approve');
          else if (label.includes('Repaying')) setStep('repay');
        },
        optimistic: [
          {
            queryKey: ['loan', loanId],
            updater: (old) => {
              const prev = old as Loan | undefined;
              return prev
                ? {
                    ...prev,
                    state: 'closed_repaid',
                    outstandingDebtAtomic: '0',
                    closedAt,
                    closeReason: 'repaid',
                    healthFactor: '0',
                  }
                : prev;
            },
          },
          {
            queryKey: ['loans'],
            updater: (old) => {
              const prev = old as LoanListResponse | undefined;
              if (!prev) return prev;
              return {
                ...prev,
                loans: prev.loans.map((l) =>
                  l.loanId.toLowerCase() === loanId.toLowerCase()
                    ? {
                        ...l,
                        state: 'closed_repaid',
                        outstandingDebtAtomic: '0',
                        closedAt,
                        closeReason: 'repaid',
                      }
                    : l,
                ),
              };
            },
          },
          {
            queryKey: ['repay-preview', loanId],
            updater: (old) => {
              const prev = old as RepayPreview | undefined;
              return prev
                ? {
                    ...prev,
                    loanState: 'closed_repaid',
                    repayable: false,
                    blockedReason: 'loan already repaid',
                    outstandingDebtAtomic: '0',
                    totalRepayAtomic: '0',
                    needsApproval: false,
                    hasSufficientBalance: true,
                  }
                : prev;
            },
          },
        ],
        invalidate: [
          ['loans'],
          ['loan', loanId],
          ['repay-preview', loanId],
          ['portfolio'],
          ['pool-stats'],
        ],
        onSuccess: async (txHashes) => {
          const repayTx = txHashes[txHashes.length - 1]!;
          setStep('recording');
          try {
            await Loans.recordRepaySubmission(getClient(), loanId, { txHash: repayTx });
          } catch {
            /* reconciler backfill */
          }
          setStep('done');

          qc.setQueryData<Loan | undefined>(['loan', loanId], (old) =>
            old ? { ...old, closedTxHash: repayTx } : old,
          );
          qc.setQueriesData<LoanListResponse | undefined>({ queryKey: ['loans'] }, (old) => {
            if (!old) return old;
            return {
              ...old,
              loans: old.loans.map((l) =>
                l.loanId.toLowerCase() === loanId.toLowerCase()
                  ? { ...l, closedTxHash: repayTx }
                  : l,
              ),
            };
          });

          markLoanSettling(loanId, 60_000);
          track.loanRepaid({
            loanId,
            principalUsdc: preview.outstandingDebtAtomic,
            daysHeld: Math.max(0, Math.floor((Date.now() / 1000 - preview.maturityTs) / 86_400)),
          });
        },
        successMessage: {
          title: 'Repayment confirmed',
          description: 'Loan closed, collateral released to your wallet.',
          announce: 'Loan repaid in full. Collateral released to your wallet.',
        },
        failureMessage: { title: 'Could not repay loan' },
      });

      return hashes[hashes.length - 1]!;
    },
    onError: () => {
      setStep('idle');
    },
  });

  return {
    repay: () => mutation.mutateAsync(),
    step,
    isPending: mutation.isPending || txFlow.isPending,
    error: mutation.error ?? txFlow.error,
    txHash: mutation.data,
    signer: ensureSigner,
  };
}
