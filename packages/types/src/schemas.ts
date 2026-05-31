/**
 * Shared zod schemas — single source of truth for client + server validation.
 *
 * Spec reference: §8 Forms — "same schemas as backend validation".
 *
 * Note: zod is a peer dep of consumers; this package keeps it as an optional
 * import via dynamic `import type`. Both the @revalon/web and the Server
 * Actions in apps/web import zod directly.
 */
import { z } from 'zod';

/** Standard Ethereum address — accepts checksummed or lowercase. */
export const AddressSchema = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/u, 'Not a valid Ethereum address');

/** AtomicAmount — a non-negative bigint-shaped decimal string. */
export const AtomicAmountSchema = z
  .string()
  .regex(/^\d+$/u, 'Must be a non-negative integer atomic value');

/** Tx hash — 32-byte hex. */
export const TxHashSchema = z
  .string()
  .regex(/^0x[a-fA-F0-9]{64}$/u, 'Not a valid transaction hash');

/** Loan id — same shape as a hash, identified separately for clarity. */
export const LoanIdSchema = TxHashSchema;

// ── Borrow form ──────────────────────────────────────────────────────
//
// The borrow page lets the user request a quote for up to 500 USDC against
// their bundle. Term is any whole number of days from 1 to 60 (the protocol
// envelope in beta) — the UI surfaces 1/7/14/30/60 as quick presets plus a
// custom calendar picker. The form schema is shared with the next-safe-action
// server action and the API request body.

export const BORROW_TERM_MIN_DAYS = 1;
export const BORROW_TERM_MAX_DAYS = 60;

/** Matches on-chain RelayPolicyRegistry.minLoanPrincipal (100 USDC, 6 decimals). */
export const MIN_LOAN_PRINCIPAL_USDC = 100;
export const MIN_LOAN_PRINCIPAL_ATOMIC = '100000000';

/**
 * Stringified whole number of days. We keep the value as a string (not
 * `z.number()`) because the borrow form state is driven by HTML form inputs
 * and react-hook-form's default value typing for `<input>` and `<select>` is
 * string; coercing in the resolver keeps zod's input / output the same shape
 * and avoids `string | undefined`-vs-`string` mismatches with `zodResolver`.
 */
export const BorrowTermSchema = z
  .string()
  .regex(/^\d+$/u, 'Term must be a whole number of days')
  .refine((v) => Number(v) >= BORROW_TERM_MIN_DAYS, `Minimum term is ${BORROW_TERM_MIN_DAYS} days`)
  .refine(
    (v) => Number(v) <= BORROW_TERM_MAX_DAYS,
    `Maximum term is ${BORROW_TERM_MAX_DAYS} days in beta`,
  );
export type BorrowTerm = z.infer<typeof BorrowTermSchema>;

export const BorrowFormSchema = z.object({
  /** Human-readable amount the user typed — converted to atomic before send. */
  principal: z
    .string()
    .trim()
    .min(1, 'Enter an amount')
    .refine((v) => /^\d+(?:\.\d{1,6})?$/u.test(v), 'Must be a USDC amount with at most 6 decimals')
    .refine(
      (v) => Number(v) >= MIN_LOAN_PRINCIPAL_USDC,
      `Minimum borrow is ${MIN_LOAN_PRINCIPAL_USDC} USDC`,
    )
    .refine((v) => Number(v) <= 500, 'Maximum borrow is 500 USDC in beta'),
  termDays: BorrowTermSchema,
});

export type BorrowFormValues = z.infer<typeof BorrowFormSchema>;

// ── Deposit / Withdraw forms ─────────────────────────────────────────
export const DepositFormSchema = z.object({
  amount: z
    .string()
    .trim()
    .min(1, 'Enter an amount')
    .refine((v) => /^\d+(?:\.\d{1,6})?$/u.test(v), 'Must be a USDC amount'),
});
export type DepositFormValues = z.infer<typeof DepositFormSchema>;

export const WithdrawFormSchema = z.object({
  rlUsdcAmount: z
    .string()
    .trim()
    .min(1, 'Enter an amount')
    .refine((v) => /^\d+(?:\.\d{1,18})?$/u.test(v), 'Must be an rlUSDC amount'),
});
export type WithdrawFormValues = z.infer<typeof WithdrawFormSchema>;

// ── Faucet form ──────────────────────────────────────────────────────
export const FaucetClaimSchema = z.object({
  asset: z.enum(['usdc', 'ctf', 'pusd', 'pol']),
});
export type FaucetClaimValues = z.infer<typeof FaucetClaimSchema>;

// ── Quote request (API body) ─────────────────────────────────────────
export const QuoteRequestSchema = z.object({
  borrowerAddress: AddressSchema,
  snapshotId: z.string().min(1),
  principalAtomic: AtomicAmountSchema,
  maturityTs: z.number().int().positive(),
  settlementAsset: z.enum(['USDC', 'pUSD']).optional(),
});
export type QuoteRequestValues = z.infer<typeof QuoteRequestSchema>;
