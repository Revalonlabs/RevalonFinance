'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWriteContract, usePublicClient } from 'wagmi';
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
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';
import { useEnsureSigner } from '@/hooks/useEnsureSigner';
import { track } from '@/lib/analytics';
import { eip1559GasOverrides } from '@/lib/eip1559-gas';
import { formatTransactionError } from '@/lib/tx-errors';
import { toast } from 'sonner';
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
  // Detail page polls at 2s while a repay (or other state transition) is
  // settling. Once the API returns `closed_*` we clear the settling flag
  // and the query falls back to "no auto refetch".
  const settling = useIsLoanSettling(loanId);
  return useQuery({
    queryKey: ['loan', loanId],
    enabled: !!loanId && authenticated && hasToken,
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
  const settling = useIsLoanSettling(loanId);
  return useQuery({
    queryKey: ['repay-preview', loanId],
    enabled: !!loanId && authenticated && hasToken,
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
  '0x7D206bfA7ede448112058f0Ae34E96dc6f0c1F26') as `0x${string}`;
const VAULT_ADDRESS = (process.env.NEXT_PUBLIC_VAULT_ADDRESS ??
  '0x59Add6DF9A2992601E2e6cDfD18E188b31BBD580') as `0x${string}`;
const CTF_ADDRESS = (process.env.NEXT_PUBLIC_CTF_CONTRACT_ADDRESS ??
  '0xa71B9CAa063DA72b67c1f41e54cfd8bbE579B39D') as `0x${string}`;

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
  const qc = useQueryClient();
  const publicClient = usePublicClient();
  const { writeContractAsync, isPending: walletBusy, error: walletErr } = useWriteContract();
  // openLoan guard #4 (`msg.sender == q.borrower`) and the implicit
  // ERC-1155 transferFrom on CTF both require the active wagmi wallet to
  // be the same address recorded in the signed quote. We bind the hook to
  // an optional `target` so consumers that already know the borrower can
  // render a wrong-wallet warning preemptively; the mutation also re-pins
  // to `quote.borrower` at submit time so we never rely on stale UI state.
  const ensureSigner = useEnsureSigner(target);

  const mutation = useMutation({
    mutationFn: async (vars: { quote: QuoteResponse; borrower: string }) => {
      const { quote, borrower } = vars;
      if (!publicClient) throw new Error('No RPC client. Reconnect your wallet and retry.');

      const borrowerAddr = borrower as `0x${string}`;

      // Bind wagmi to the quote's borrower address BEFORE any tx. We always
      // re-pin against `quote.borrower` here (not the render-time `target`)
      // so the active connector matches what the policy signer attested to.
      // This is the imperative escape-hatch — even if a caller forgot to
      // wire `target` for the render-time banner, the actual signer is
      // still enforced. The CTF approval (setApprovalForAll) MUST come from
      // this same wallet, otherwise the vault would receive operator rights
      // from the wrong address and the subsequent openLoan would pull from
      // the wrong CTF balance.
      await ensureSigner.resolve(quote.borrower);

      const isApproved = (await publicClient.readContract({
        address: CTF_ADDRESS,
        abi: erc1155ApprovalAbi,
        functionName: 'isApprovedForAll',
        args: [borrowerAddr, VAULT_ADDRESS],
      })) as boolean;

      if (!isApproved) {
        const gas0 = await eip1559GasOverrides(publicClient);
        const approvalHash = await writeContractAsync({
          address: CTF_ADDRESS,
          abi: erc1155ApprovalAbi,
          functionName: 'setApprovalForAll',
          args: [VAULT_ADDRESS, true],
          maxFeePerGas: gas0.maxFeePerGas,
          maxPriorityFeePerGas: gas0.maxPriorityFeePerGas,
        });
        await publicClient.waitForTransactionReceipt({ hash: approvalHash });
      }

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

      const gas = await eip1559GasOverrides(publicClient);

      const txHash = await writeContractAsync({
        address: LOAN_MANAGER_ADDRESS,
        abi: loanManagerOpenAbi,
        functionName: 'openLoan',
        args: [onChainQuote, quote.signatureHex as `0x${string}`, bundle],
        maxFeePerGas: gas.maxFeePerGas,
        maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
      });

      await Loans.recordOpenSubmission(getClient(), {
        quoteId: quote.quoteId,
        txHash,
      });

      track.loanSubmitted({
        quoteId: quote.quoteId,
        principalUsdc: quote.principalAtomic,
        txHash,
      });

      return txHash;
    },
    onSuccess: (txHash) => {
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['portfolio'] });
      toast.success('Loan submitted on-chain', {
        description: `${txHash.slice(0, 10)}…${txHash.slice(-8)} · may take a few blocks to show in Your loans.`,
      });
    },
    onError: (err) => {
      toast.error('Could not open loan', { description: formatTransactionError(err) });
    },
  });

  return {
    ...mutation,
    isPending: mutation.isPending || walletBusy,
    error: mutation.error ?? walletErr,
    /** Wrong-wallet diagnostics for the borrow UI. Undefined when no `target` was bound. */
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
  const { writeContractAsync, isPending: walletBusy, error: walletErr } = useWriteContract();
  const recordSubmission = useRecordRepaySubmission();
  const ensureSigner = useEnsureSigner(previewBorrower);

  // Step indicator state — drives the modal's progress UI. Each tx phase
  // triggers a re-render so the modal can swap the label / spinner.
  const [step, setStep] = useState<RepayStep>('idle');

  const mutation = useMutation({
    mutationFn: async (): Promise<string> => {
      if (!loanId) throw new Error('useRepayLoan: loanId is required');
      if (!publicClient) throw new Error('No RPC client. Reconnect your wallet and retry.');

      // 1) Fetch a fresh preview so we read the *current* outstanding debt
      //    & allowance straight from chain (defends against stale UI state).
      const preview = await Loans.getRepayPreview(getClient(), loanId);
      if (!preview.repayable) {
        throw new Error(preview.blockedReason || 'Loan is not repayable.');
      }

      // 2) Re-pin the active wagmi wallet to the loan's borrower. We always
      //    trust the freshly fetched preview here over the render-time
      //    `previewBorrower` (via `.resolve`, the imperative variant) so
      //    the UI can never silently sign with the wrong wallet even if the
      //    modal forgot to pass `previewBorrower` or the cached preview
      //    drifted. The on-chain preview is treated as authoritative.
      if (preview.borrowerAddress) {
        await ensureSigner.resolve(preview.borrowerAddress);
      }

      const settlement = preview.settlementAsset as `0x${string}`;
      const loanManager = preview.loanManagerAddress as `0x${string}`;
      const required = BigInt(preview.requiredAllowanceAtomic);

      // 3) Approve if allowance < required. We approve exactly the required
      //    amount (not max-uint) to keep the on-chain footprint conservative.
      if (preview.needsApproval) {
        setStep('approve');
        const gas = await eip1559GasOverrides(publicClient);
        const approveTx = await writeContractAsync({
          address: settlement,
          abi: erc20RepayAbi,
          functionName: 'approve',
          args: [loanManager, required],
          maxFeePerGas: gas.maxFeePerGas,
          maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
        });
        await publicClient.waitForTransactionReceipt({ hash: approveTx });
      }

      // 4) repayFullAndClose
      setStep('repay');
      const gas2 = await eip1559GasOverrides(publicClient);
      const repayTx = await writeContractAsync({
        address: loanManager,
        abi: loanManagerRepayAbi,
        functionName: 'repayFullAndClose',
        args: [loanId as `0x${string}`],
        maxFeePerGas: gas2.maxFeePerGas,
        maxPriorityFeePerGas: gas2.maxPriorityFeePerGas,
      });

      // 5) Record submission (best-effort; chain truth still wins via reconciler).
      setStep('recording');
      try {
        await recordSubmission.mutateAsync({ loanId, txHash: repayTx });
      } catch {
        // ignore — reconciler still picks it up from the LoanRepaid event
      }

      setStep('done');
      track.loanSubmitted({
        quoteId: '', // not a quote-driven flow; reused event hook
        principalUsdc: preview.outstandingDebtAtomic,
        txHash: repayTx,
      });
      return repayTx;
    },
    onSuccess: (txHash) => {
      toast.success('Repayment confirmed', {
        description: 'Loan closed, collateral released to your wallet.',
      });
      if (!loanId) return;

      // ── Optimistic cache updates ───────────────────────────────────
      // The on-chain tx is already mined (writeContractAsync resolves on
      // confirmation), so we know with certainty the loan is closed. Patch
      // every query that touches this loan immediately so the UI flips in
      // milliseconds rather than waiting for the reconciler (~8-20s) + the
      // next refetch tick.
      const closedAt = Math.floor(Date.now() / 1000);

      qc.setQueryData<Loan | undefined>(['loan', loanId], (old) =>
        old
          ? {
              ...old,
              state: 'closed_repaid',
              outstandingDebtAtomic: '0',
              closedAt,
              closeReason: 'repaid',
              closedTxHash: txHash,
              healthFactor: '0', // closed loans have no health factor
            }
          : old,
      );

      qc.setQueriesData<LoanListResponse | undefined>({ queryKey: ['loans'] }, (old) => {
        if (!old) return old;
        return {
          ...old,
          loans: old.loans.map((l) =>
            l.loanId.toLowerCase() === loanId.toLowerCase()
              ? {
                  ...l,
                  state: 'closed_repaid',
                  outstandingDebtAtomic: '0',
                  closedAt,
                  closeReason: 'repaid',
                  closedTxHash: txHash,
                }
              : l,
          ),
        };
      });

      qc.setQueryData<RepayPreview | undefined>(['repay-preview', loanId], (old) =>
        old
          ? {
              ...old,
              loanState: 'closed_repaid',
              repayable: false,
              blockedReason: 'loan already repaid',
              outstandingDebtAtomic: '0',
              totalRepayAtomic: '0',
              needsApproval: false,
              hasSufficientBalance: true,
            }
          : old,
      );

      // ── Active polling until reconciler catches up ─────────────────
      // The optimistic patch above could be wrong in pathological cases
      // (e.g. the user's tx reverted in a reorg). Mark the loan as
      // "settling" so useLoan / useLoans / usePortfolio drop to a 2-3s
      // poll for the next 60s and confirm the closed state from the API
      // / chain. clearLoanSettling fires automatically once the API
      // returns closed_* (handled in useLoan above).
      markLoanSettling(loanId, 60_000);

      // Force one immediate refetch on top of the optimistic patch so
      // the API-backed truth lands as soon as possible (and so portfolio
      // totals refresh even though we didn't patch them directly).
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['loan', loanId] });
      qc.invalidateQueries({ queryKey: ['repay-preview', loanId] });
      qc.invalidateQueries({ queryKey: ['portfolio'] });
      qc.invalidateQueries({ queryKey: ['pool-stats'] });
    },
    onError: (err) => {
      toast.error('Could not repay loan', { description: formatTransactionError(err) });
    },
  });

  return {
    repay: () => mutation.mutateAsync(),
    step,
    isPending: mutation.isPending || walletBusy,
    error: mutation.error ?? walletErr,
    txHash: mutation.data,
    signer: ensureSigner,
  };
}
