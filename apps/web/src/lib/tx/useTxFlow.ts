'use client';

/**
 * useTxFlow — the one hook that runs every mutation in the app.
 *
 * BEFORE: every mutation hook (useOpenLoan, useRepayLoan, useDepositToPool,
 * useWithdrawFromPool) re-implemented the 8-step ensure-signer → approve →
 * write → wait-receipt → record → invalidate → analytics dance. ~120 lines
 * duplicated × 4 = ~500 LOC of state bugs waiting to happen.
 *
 * AFTER: callers describe their tx as a TxAction + an array of steps. The
 * flow handles:
 *   1. Push to TxStore so it survives refresh + appears in TxDrawer.
 *   2. ensureSigner — fail fast on wrong-wallet.
 *   3. For each step: estimate EIP-1559 gas, write, await receipt.
 *   4. Optimistic cache updates + rollback on failure.
 *   5. Invalidate downstream queries on success.
 *   6. RUM marks for /Sentry → tx-flow latency dashboards.
 *   7. Screen-reader announcement on success.
 *
 * Spec reference: §5.1 useTxFlow.
 */

import { usePrivy, useSendTransaction } from '@privy-io/react-auth';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { usePublicClient, useWriteContract } from 'wagmi';

import { announce } from '@/lib/a11y/announcer';
import { eip1559GasOverrides } from '@/lib/eip1559-gas';
import { useOnlineStatus } from '@/lib/offline/useOnlineStatus';
import { formatTransactionError } from '@/lib/tx-errors';
import { formatOpenLoanError } from '@/lib/loan-open-errors';
import { markTxComplete, markTxPhase, markTxStart } from '@/lib/instrumentation';
import { useEnsureSigner } from '@/hooks/useEnsureSigner';

import {
  buildSponsoredTransactionRequest,
  shouldSponsorTransaction,
  SPONSORED_TX_UI_OPTIONS,
} from './privy-gas-sponsorship';
import { useTxStore, type Tx, type TxAction, type TxError } from './store';

/** A single on-chain step in a multi-tx flow. */
export interface TxStep {
  /** Human label — shown in the TxDrawer ("Approving USDC", "Repaying"). */
  label: string;
  /**
   * Returns the writeContract args. Receives the latest signer address so
   * callers can pin to the freshly-resolved wallet. The shape is the wagmi
   * `writeContractAsync` request — typed loosely here so callers can use any
   * abi shape; the cast happens inside `execute()`.
   */
  build: (signer: `0x${string}`) => Promise<TxStepArgs> | TxStepArgs;
  /**
   * Wait policy. Default: 1 confirmation. Set higher for high-value txs.
   */
  confirmations?: number;
}

export interface TxStepArgs {
  address: `0x${string}`;
  abi: readonly unknown[];
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}

export interface OptimisticUpdate<T = unknown> {
  queryKey: QueryKey;
  /** Receives previous data; returns new data. Return undefined for no-op. */
  updater: (prev: T | undefined) => T | undefined;
}

export interface TxFlowOptions {
  /** Discriminator stored in TxStore — drives TxDrawer copy + analytics tags. */
  action: TxAction;
  /** Borrower / lender address. Wagmi will be re-pinned to this before signing. */
  signer: string;
  steps: TxStep[];
  /**
   * Mutations to apply BEFORE the first signature. Auto-rolled-back on failure
   * (we re-invalidate the queryKey to refetch authoritative state).
   */
  optimistic?: OptimisticUpdate[];
  /** QueryKeys to invalidate on confirmation. */
  invalidate?: QueryKey[];
  /** Called after the last successful step. Receives all tx hashes. */
  onSuccess?: (hashes: `0x${string}`[], txId: string) => void | Promise<void>;
  /** Toast / announcer copy shown on success. */
  successMessage?: { title: string; description?: string; announce?: string };
  /** Toast copy shown on failure. */
  failureMessage?: { title: string };
  /** Fired at the start of each on-chain step (drives modal step indicators). */
  onStepStart?: (index: number, label: string) => void;
}

export interface TxFlowResult {
  execute: (opts: TxFlowOptions) => Promise<`0x${string}`[]>;
  isPending: boolean;
  error: unknown;
}

export function useTxFlow(): TxFlowResult {
  const qc = useQueryClient();
  const publicClient = usePublicClient();
  const { writeContractAsync, isPending: walletBusy, error: walletErr } = useWriteContract();
  const { sendTransaction } = useSendTransaction();
  const { authenticated } = usePrivy();
  const ensureSigner = useEnsureSigner(undefined);
  const online = useOnlineStatus();
  const store = useTxStore.getState; // capture once; store is global
  const [sponsorBusy, setSponsorBusy] = useState(false);

  const execute = useCallback(
    async (opts: TxFlowOptions): Promise<`0x${string}`[]> => {
      if (!authenticated) {
        throw new Error('Connect a wallet before submitting a transaction.');
      }
      if (!publicClient) {
        throw new Error('No RPC client. Reconnect your wallet and retry.');
      }
      if (!online) {
        throw new Error("You're offline. Reconnect to submit transactions.");
      }

      const txId = store().create(opts.action, opts.steps[0]?.label);
      markTxStart(opts.action.kind, txId);

      // Apply optimistic updates before signing — the user sees their action
      // reflected immediately.
      const previousData: Array<{ key: QueryKey; data: unknown }> = [];
      for (const o of opts.optimistic ?? []) {
        previousData.push({ key: o.queryKey, data: qc.getQueryData(o.queryKey) });
        qc.setQueryData(o.queryKey, o.updater);
      }

      const hashes: `0x${string}`[] = [];
      try {
        const wallet = await ensureSigner.resolve(opts.signer);
        const { ensureAppChain } = await import('@/lib/ensure-chain');
        await ensureAppChain(wallet);
        const signerAddr = wallet.address as `0x${string}`;

        for (let i = 0; i < opts.steps.length; i++) {
          const step = opts.steps[i];
          opts.onStepStart?.(i, step.label);
          store().update(txId, { status: 'awaiting_signature', stepLabel: step.label });
          markTxPhase(opts.action.kind, txId, 'awaiting_signature');

          const args = await step.build(signerAddr);
          const gas = await eip1559GasOverrides(publicClient);

          // CRITICAL: estimate the gas LIMIT ourselves via the reliable
          // publicClient and pass it explicitly.
          //
          // Privy's embedded-wallet connector does NOT run viem's automatic
          // eth_estimateGas before signing — it signs whatever request it gets.
          // When `gas` is omitted the wallet signs a tx with NO gas limit
          // (parseTransaction shows `gas: undefined`), and broadcasting that
          // fails with `transaction_broadcast_failure` → surfaced to the user
          // as "HTTP request failed". Estimating here guarantees a valid limit
          // and, because viem skips its own estimation when `gas` is provided,
          // also avoids the connector's flaky estimation path entirely.
          const gasLimit = await estimateGasLimit(publicClient, args, signerAddr);
          const chainId = publicClient.chain?.id ?? (await publicClient.getChainId());
          const sponsor = shouldSponsorTransaction(wallet, chainId);

          let hash: `0x${string}`;
          if (sponsor) {
            // Privy native gas sponsorship: pass sponsor:true + hide wallet UI.
            // Requires dashboard toggle + "Allow transactions from the client".
            const request = buildSponsoredTransactionRequest(args, {
              chainId,
              from: signerAddr,
              gasLimit,
              maxFeePerGas: gas.maxFeePerGas,
              maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
            });
            setSponsorBusy(true);
            try {
              const result = await withSignatureTimeout(
                sendTransaction(request, {
                  sponsor: true,
                  uiOptions: SPONSORED_TX_UI_OPTIONS,
                  address: signerAddr,
                }),
              );
              hash = result.hash;
            } finally {
              setSponsorBusy(false);
            }
          } else {
            // External wallets (MetaMask, etc.) — user pays gas via wagmi.
            // wagmi's writeContractAsync has many overloads keyed off the abi
            // generic — none of which we can satisfy from an opaque TxStep. We
            // hand off via an explicit cast: the caller proved the abi/args at
            // step.build, so this is a safe boundary.
            const writeArgs = {
              ...args,
              // Pin the sender to the resolved signer. ensureSigner.resolve()
              // already switched the wagmi connector to this wallet; pinning
              // `account` is defense-in-depth — if the connector somehow didn't
              // switch, wagmi throws "account not found" instead of silently
              // signing with the wrong wallet (e.g. an injected MetaMask).
              account: signerAddr,
              maxFeePerGas: gas.maxFeePerGas,
              maxPriorityFeePerGas: gas.maxPriorityFeePerGas,
              ...(gasLimit ? { gas: gasLimit } : {}),
            } as Parameters<typeof writeContractAsync>[0];
            hash = await withSignatureTimeout(writeContractAsync(writeArgs));
          }
          hashes.push(hash);
          store().appendHash(txId, hash);
          store().setStatus(txId, 'submitted', { stepLabel: step.label });
          markTxPhase(opts.action.kind, txId, 'submitted');

          let receipt;
          try {
            receipt = await publicClient.waitForTransactionReceipt({
              hash,
              confirmations: step.confirmations ?? 1,
              pollingInterval: 1_500,
              timeout: 120_000,
            });
          } catch {
            // Amoy RPC can lag behind waitForTransactionReceipt — fall back to a
            // direct receipt read before surfacing a timeout to the user.
            receipt = await publicClient.getTransactionReceipt({ hash });
            if (!receipt) {
              throw new Error(`Transaction confirmation timeout (${hash})`);
            }
          }
          store().setStatus(txId, 'mined', {
            stepLabel: step.label,
            blockNumber: Number(receipt.blockNumber),
          });
          markTxPhase(opts.action.kind, txId, 'mined');

          if (receipt.status !== 'success') {
            throw new Error(`Transaction reverted on chain (${hash})`);
          }
        }

        await opts.onSuccess?.(hashes, txId);
        store().setStatus(txId, 'confirmed');
        markTxPhase(opts.action.kind, txId, 'confirmed');
        markTxComplete(opts.action.kind, txId, 'confirmed');
        useTxStore.getState().dismiss(txId);

        // Invalidate downstream consumers — the realtime stream often beats
        // these but the manual invalidation guarantees consistency.
        opts.invalidate?.forEach((qk) => qc.invalidateQueries({ queryKey: qk }));

        if (opts.successMessage) {
          toast.success(opts.successMessage.title, {
            description: opts.successMessage.description,
          });
          announce(
            opts.successMessage.announce ??
              `${opts.successMessage.title}${opts.successMessage.description ? '. ' + opts.successMessage.description : ''}`,
            'polite',
          );
        }
        return hashes;
      } catch (err) {
        // Rollback optimistic state — re-set the captured snapshots, then
        // invalidate so the server's truth lands ASAP.
        for (const prev of previousData) {
          qc.setQueryData(prev.key, prev.data);
          qc.invalidateQueries({ queryKey: prev.key });
        }
        const error = toTxError(err, opts.action.kind);
        store().fail(txId, error);
        markTxComplete(opts.action.kind, txId, 'failed');
        if (opts.failureMessage) {
          toast.error(opts.failureMessage.title, { description: error.message });
          announce(
            error.userRejected
              ? 'Transaction cancelled in wallet'
              : `${opts.failureMessage.title}. ${error.message}`,
            error.userRejected ? 'polite' : 'assertive',
          );
        }
        // Surface to Sentry asynchronously — never block the throw.
        reportSentryException(err, { action: opts.action.kind, txId });
        throw err;
      }
    },
    [
      authenticated,
      publicClient,
      online,
      qc,
      store,
      writeContractAsync,
      sendTransaction,
      ensureSigner,
    ],
  );

  return {
    execute,
    isPending: walletBusy || sponsorBusy,
    error: walletErr,
  };
}

/**
 * Estimate the gas limit for a contract step via the reliable publicClient.
 *
 * Returns a bigint with 25% headroom on success. If estimation reverts, the tx
 * itself would revert — rethrow so the user sees the real reason instead of a
 * doomed signature. If estimation fails for transport reasons (RPC hiccup), we
 * fall back to a safe ceiling (unused gas is refunded) so the wallet can still
 * sign a broadcastable tx rather than one with no gas limit.
 */
async function estimateGasLimit(
  publicClient: NonNullable<ReturnType<typeof usePublicClient>>,
  args: TxStepArgs,
  account: `0x${string}`,
): Promise<bigint | undefined> {
  const params = {
    account,
    address: args.address,
    abi: args.abi,
    functionName: args.functionName,
    args: args.args,
    value: args.value,
  } as Parameters<typeof publicClient.estimateContractGas>[0];
  try {
    const est = await publicClient.estimateContractGas(params);
    return (est * 125n) / 100n;
  } catch (err) {
    if (isLikelyRevert(err)) throw err;
    // Transport/estimation hiccup — pick a generous ceiling so the signed tx
    // still has a valid, broadcastable gas limit.
    return 1_200_000n;
  }
}

/** Max time to wait for a wallet to return a signature before giving up. */
const SIGNATURE_TIMEOUT_MS = 240_000;

/**
 * Race a wallet signature against a generous timeout. Embedded wallets resolve
 * near-instantly; external wallets (MetaMask) leave the user time to confirm.
 * If neither resolves in 4 minutes the request is almost certainly wedged — we
 * reject with a calm, actionable message so the TxDrawer item leaves the
 * spinner state and becomes a dismissible error rather than hanging forever.
 */
function withSignatureTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(
        new Error(
          'The wallet did not respond in time. If you approved the transaction, it may still complete — check your portfolio shortly.',
        ),
      );
    }, SIGNATURE_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer)) as Promise<T>;
}

function isLikelyRevert(err: unknown): boolean {
  const name = (err as { name?: string })?.name ?? '';
  const msg = (err as { message?: string })?.message ?? '';
  return (
    /revert|ContractFunctionRevertedError|ContractFunctionExecutionError|execution reverted/i.test(
      `${name} ${msg}`,
    ) && !/http request failed|fetch failed|load failed|timeout/i.test(msg.toLowerCase())
  );
}

function toTxError(err: unknown, actionKind?: TxAction['kind']): TxError {
  const message =
    actionKind === 'open_loan' ? formatOpenLoanError(err) : formatTransactionError(err);
  // wagmi/viem return a `UserRejectedRequestError` when the user rejects.
  const anyErr = err as { code?: string | number; name?: string; shortMessage?: string };
  const code = String(anyErr?.code ?? anyErr?.name ?? 'UNKNOWN');
  const userRejected =
    /user rejected/i.test(message) ||
    /UserRejectedRequest/.test(String(anyErr?.name ?? '')) ||
    anyErr?.code === 4001;
  return { code, message, userRejected };
}

// IMPORTANT: read Sentry off `window` instead of dynamic-importing
// `@sentry/nextjs`. A static `import '@sentry/nextjs'` (even when wrapped in
// `await import`) makes Next/webpack trace the full server graph
// (@sentry/node + @fastify/otel + @opentelemetry/instrumentation) into the
// client bundle and emit "Critical dependency: the request of a dependency is
// an expression" warnings on every compile. `sentry.client.config.ts`
// installs the SDK on `window.Sentry` at boot.
type SentryHub = {
  captureException: (e: unknown, ctx?: { extra?: Record<string, unknown> }) => void;
};

function reportSentryException(err: unknown, extra: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  const Sentry = window as unknown as { Sentry?: SentryHub; __SENTRY__?: { hub?: SentryHub } };
  const hub = Sentry.Sentry ?? Sentry.__SENTRY__?.hub;
  if (!hub) return;
  try {
    hub.captureException(err, { extra });
  } catch {
    /* swallow */
  }
}

// Re-export tx selectors as a convenience.
export type { Tx };
