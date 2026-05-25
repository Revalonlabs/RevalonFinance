'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useWriteContract, usePublicClient } from 'wagmi';
import { Loans, Quotes } from '@revalon/sdk';
import type { LoanListResponse, QuoteRequest, QuoteResponse } from '@revalon/types';
import { usePrivy } from '@privy-io/react-auth';
import { getClient } from '@/lib/api';
import { useHasUsableAccessToken } from '@/hooks/usePrivyAccessToken';
import { track } from '@/lib/analytics';
import { eip1559GasOverrides } from '@/lib/eip1559-gas';
import { formatTransactionError } from '@/lib/tx-errors';
import { toast } from 'sonner';

export function useLoans(address: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['loans', address],
    enabled: !!address && authenticated && hasToken,
    queryFn: () => Loans.listLoans(getClient(), address!),
    select: (data: LoanListResponse): LoanListResponse => ({
      ...data,
      loans: data.loans ?? [],
      pendingOpens: data.pendingOpens ?? [],
    }),
    staleTime: 10_000,
    refetchInterval: (query) => {
      const pending = query.state.data?.pendingOpens?.length ?? 0;
      return pending > 0 ? 5_000 : 45_000;
    },
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}

export function useLoan(loanId: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['loan', loanId],
    enabled: !!loanId && authenticated && hasToken,
    queryFn: () => Loans.getLoan(getClient(), loanId!),
  });
}

export function useRepayPreview(loanId: string | undefined) {
  const { authenticated } = usePrivy();
  const hasToken = useHasUsableAccessToken();
  return useQuery({
    queryKey: ['repay-preview', loanId],
    enabled: !!loanId && authenticated && hasToken,
    queryFn: () => Loans.getRepayPreview(getClient(), loanId!),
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
export function useOpenLoan() {
  const qc = useQueryClient();
  const publicClient = usePublicClient();
  const { writeContractAsync, isPending: walletBusy, error: walletErr } = useWriteContract();

  const mutation = useMutation({
    mutationFn: async (vars: { quote: QuoteResponse; borrower: string }) => {
      const { quote, borrower } = vars;
      if (!publicClient) throw new Error('No RPC client. Reconnect your wallet and retry.');

      const borrowerAddr = borrower as `0x${string}`;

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
}

export function useRepayLoan(loanId: string | undefined): UseRepayLoanResult {
  const qc = useQueryClient();
  const publicClient = usePublicClient();
  const { writeContractAsync, isPending: walletBusy, error: walletErr } = useWriteContract();
  const recordSubmission = useRecordRepaySubmission();

  let currentStep: RepayStep = 'idle';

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

      const settlement = preview.settlementAsset as `0x${string}`;
      const loanManager = preview.loanManagerAddress as `0x${string}`;
      const required = BigInt(preview.requiredAllowanceAtomic);

      // 2) Approve if allowance < required. We approve exactly the required
      //    amount (not max-uint) to keep the on-chain footprint conservative.
      if (preview.needsApproval) {
        currentStep = 'approve';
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

      // 3) repayFullAndClose
      currentStep = 'repay';
      const gas2 = await eip1559GasOverrides(publicClient);
      const repayTx = await writeContractAsync({
        address: loanManager,
        abi: loanManagerRepayAbi,
        functionName: 'repayFullAndClose',
        args: [loanId as `0x${string}`],
        maxFeePerGas: gas2.maxFeePerGas,
        maxPriorityFeePerGas: gas2.maxPriorityFeePerGas,
      });

      // 4) Record submission (best-effort; chain truth still wins via reconciler).
      currentStep = 'recording';
      try {
        await recordSubmission.mutateAsync({ loanId, txHash: repayTx });
      } catch {
        // ignore — reconciler still picks it up from the LoanRepaid event
      }

      currentStep = 'done';
      track.loanSubmitted({
        quoteId: '', // not a quote-driven flow; reused event hook
        principalUsdc: preview.outstandingDebtAtomic,
        txHash: repayTx,
      });
      return repayTx;
    },
    onSuccess: () => {
      toast.success('Repayment submitted', { description: 'Your loan will close once confirmed.' });
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['loan', loanId] });
      qc.invalidateQueries({ queryKey: ['repay-preview', loanId] });
      qc.invalidateQueries({ queryKey: ['portfolio'] });
    },
    onError: (err) => {
      toast.error('Could not repay loan', { description: formatTransactionError(err) });
    },
  });

  return {
    repay: () => mutation.mutateAsync(),
    step: currentStep,
    isPending: mutation.isPending || walletBusy,
    error: mutation.error ?? walletErr,
    txHash: mutation.data,
  };
}
