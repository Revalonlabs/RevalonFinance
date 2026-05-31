'use client';

/**
 * DepositWithdrawCard — the primary action surface on /earn.
 *
 * Wraps two forms in a Radix `Tabs`:
 *   • Deposit (USDC → rlUSDC via RelayLendingPool.deposit)
 *   • Withdraw (rlUSDC → USDC via RelayLendingPool.withdraw)
 *
 * Why a single tabbed card instead of two separate cards?
 *   – Matches the mental model: one "manage liquidity" surface.
 *   – Lets us keep the right column ("Your lender position") as the
 *     read-only mirror.
 *   – Keeps the deposit / withdraw forms visually identical (input + Max + CTA).
 */

import { useMemo, useState, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowDownToLine, ArrowUpFromLine, RefreshCw } from 'lucide-react';

import {
  parseUSDC,
  DepositFormSchema,
  WithdrawFormSchema,
  type DepositFormValues,
  type WithdrawFormValues,
  type LenderPosition,
  type PoolStats,
} from '@revalon/types';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Money } from '@/components/Money';
import { CelebrationBurst } from '@/components/CelebrationBurst';
import { TxLink } from '@/components/TxLink';
import { surfacePremium } from '@/lib/chrome';
import { shouldCelebrateFirstDeposit } from '@/lib/first-deposit-celebration';
import { settlementDisplaySymbol } from '@/lib/wallet-stablecoins';
import { useDepositToPool, useWithdrawFromPool } from '@/hooks/usePool';
import { formatTransactionError } from '@/lib/tx-errors';

const SETTLEMENT_SYMBOL = settlementDisplaySymbol();

interface DepositWithdrawCardProps {
  wallet: string | undefined;
  position: LenderPosition | undefined;
  stats: PoolStats | undefined;
  /**
   * Which tab to land on. Defaults to "deposit" (the primary funnel on
   * /earn). Pass "withdraw" on /earn/positions where users are coming to
   * manage an existing balance.
   */
  initialTab?: 'deposit' | 'withdraw';
}

export function DepositWithdrawCard({
  wallet,
  position,
  stats,
  initialTab = 'deposit',
}: DepositWithdrawCardProps) {
  return (
    <Card className={surfacePremium}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 border-b border-[var(--line)] pb-5">
        <div className="space-y-1">
          <CardTitle className="text-lg font-semibold tracking-tight">
            Deposit or withdraw
          </CardTitle>
          <p className="max-w-md text-sm text-[var(--text-muted)]">
            Add {SETTLEMENT_SYMBOL} to earn. Pull out anytime.
          </p>
        </div>
      </CardHeader>
      <CardContent className="px-6 pb-8 pt-6">
        <Tabs defaultValue={initialTab}>
          <TabsList className="mb-5">
            <TabsTrigger value="deposit" className="gap-2">
              <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden />
              Deposit
            </TabsTrigger>
            <TabsTrigger value="withdraw" className="gap-2">
              <ArrowUpFromLine className="h-3.5 w-3.5" aria-hidden />
              Withdraw
            </TabsTrigger>
          </TabsList>

          <TabsContent value="deposit">
            <DepositPanel wallet={wallet} position={position} />
          </TabsContent>

          <TabsContent value="withdraw">
            <WithdrawPanel wallet={wallet} position={position} stats={stats} />
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}

// ─────────  Deposit panel  ─────────

function DepositPanel({
  wallet,
  position,
}: {
  wallet: string | undefined;
  position: LenderPosition | undefined;
}) {
  const deposit = useDepositToPool(wallet);
  const [celebrateFirstDeposit, setCelebrateFirstDeposit] = useState(false);
  const {
    register,
    setValue,
    control,
    formState: { errors, isValid },
  } = useForm<DepositFormValues>({
    resolver: zodResolver(DepositFormSchema),
    mode: 'onChange',
    defaultValues: { amount: '100' },
  });
  const amountInput = useWatch({ control, name: 'amount' });
  const amountError = errors.amount?.message;

  const amountAtomic = useMemo(() => {
    try {
      return parseUSDC(amountInput || '0');
    } catch {
      return '0';
    }
  }, [amountInput]);

  const hasPosition = position && BigInt(position.rlUsdcBalanceAtomic ?? '0') > 0n;

  return (
    <div className="space-y-5">
      <CelebrationBurst
        active={celebrateFirstDeposit}
        onComplete={() => setCelebrateFirstDeposit(false)}
      />
      <div className="space-y-2">
        <Label htmlFor="earn-deposit" className="text-sm font-medium text-[var(--text-muted)]">
          Amount ({SETTLEMENT_SYMBOL})
        </Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="earn-deposit"
            {...register('amount')}
            inputMode="decimal"
            className="h-11 min-w-0 flex-1 rounded-xl border-[var(--line)] bg-[var(--surface)] font-mono text-sm"
            aria-label={`Deposit amount in ${SETTLEMENT_SYMBOL}`}
            aria-invalid={!!amountError}
            aria-describedby={amountError ? 'earn-deposit-error' : undefined}
          />
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="shrink-0 rounded-full"
            onClick={() =>
              setValue('amount', formatUsdcInputFromAtomic(amountAtomic), {
                shouldValidate: true,
                shouldDirty: true,
              })
            }
          >
            Max
          </Button>
        </div>
        {amountError ? (
          <p id="earn-deposit-error" role="alert" className="text-[13px] font-medium text-rose-400">
            {amountError}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          className="rounded-full"
          disabled={!wallet || !isValid || BigInt(amountAtomic) <= 0n || deposit.isPending}
          onClick={() => {
            if (!wallet) return;
            const hadPriorPosition = BigInt(position?.rlUsdcBalanceAtomic ?? '0') > 0n;
            deposit.mutate(amountAtomic, {
              onSuccess: () => {
                if (shouldCelebrateFirstDeposit(wallet, hadPriorPosition)) {
                  setCelebrateFirstDeposit(true);
                }
              },
            });
          }}
        >
          {deposit.isPending ? (
            <span className="inline-flex items-center gap-2">
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
              Depositing…
            </span>
          ) : (
            'Deposit'
          )}
        </Button>
      </div>

      {deposit.error ? <ErrorBox>{errorMessage(deposit.error)}</ErrorBox> : null}

      {deposit.data ? (
        <SuccessBox label="Deposit confirmed.">
          <TxLink hash={deposit.data} variant="pill" label="Polygonscan" />
        </SuccessBox>
      ) : null}

      {hasPosition && position ? (
        <p className="border-t border-[var(--line)] pt-4 text-sm text-[var(--text-muted)]">
          Deposited{' '}
          <Money
            variant="stat"
            atomic={position.currentUsdcValueAtomic}
            symbol={SETTLEMENT_SYMBOL}
            className="inline"
          />
          {!position.indexerSynced ? null : BigInt(position.yieldEarnedAtomic || '0') > 0n ? (
            <span className="text-[var(--green)]">
              {' '}
              · +
              <Money
                variant="stat"
                accent
                atomic={position.yieldEarnedAtomic}
                symbol={SETTLEMENT_SYMBOL}
                className="inline"
              />
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

// ─────────  Withdraw panel  ─────────

function WithdrawPanel({
  wallet,
  position,
}: {
  wallet: string | undefined;
  position: LenderPosition | undefined;
  stats?: PoolStats | undefined;
}) {
  const withdraw = useWithdrawFromPool(wallet);
  const {
    register,
    setValue,
    control,
    formState: { errors, isValid },
  } = useForm<WithdrawFormValues>({
    resolver: zodResolver(WithdrawFormSchema),
    mode: 'onChange',
    defaultValues: { rlUsdcAmount: '' },
  });
  const amountInput = useWatch({ control, name: 'rlUsdcAmount' });
  const amountError = errors.rlUsdcAmount?.message;

  // rlUSDC uses the same 6-decimal atomic encoding as USDC on this pool, so
  // parseUSDC / formatUSDC are appropriate. (The contract uses 1:1 unit math
  // — see RelayLendingPool.sol; rate is dimensionless via RATE_PRECISION.)
  const rlAmountAtomic = useMemo(() => {
    try {
      return parseUSDC(amountInput || '0');
    } catch {
      return '0';
    }
  }, [amountInput]);

  const rlBalanceAtomic = position?.rlUsdcBalanceAtomic ?? '0';
  const rlBalanceBig = BigInt(rlBalanceAtomic);
  const rlAmountBig = (() => {
    try {
      return BigInt(rlAmountAtomic);
    } catch {
      return 0n;
    }
  })();

  const overBalance = rlAmountBig > 0n && rlAmountBig > rlBalanceBig;

  const noPosition = rlBalanceBig === 0n;

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="earn-withdraw" className="text-sm font-medium text-[var(--text-muted)]">
            Amount (rlUSDC)
          </Label>
          <span className="font-mono text-[11px] text-[var(--text-faint)]">
            Balance: <Money atomic={rlBalanceAtomic} symbol="rlUSDC" />
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            id="earn-withdraw"
            {...register('rlUsdcAmount')}
            inputMode="decimal"
            placeholder={noPosition ? 'No rlUSDC balance' : '0.0'}
            className="h-11 min-w-0 flex-1 rounded-xl border-[var(--line)] bg-[var(--surface)] font-mono text-sm"
            aria-label="Withdraw amount in rlUSDC"
            aria-invalid={!!amountError || overBalance}
            aria-describedby={amountError || overBalance ? 'earn-withdraw-error' : undefined}
            disabled={noPosition}
          />
          <Button
            type="button"
            variant="secondary"
            size="lg"
            className="shrink-0 rounded-full"
            disabled={noPosition}
            onClick={() =>
              setValue('rlUsdcAmount', formatUsdcInputFromAtomic(rlBalanceAtomic), {
                shouldValidate: true,
                shouldDirty: true,
              })
            }
          >
            Max
          </Button>
        </div>
        {amountError ? (
          <p
            id="earn-withdraw-error"
            role="alert"
            className="text-[13px] font-medium text-rose-400"
          >
            {amountError}
          </p>
        ) : overBalance ? (
          <p
            id="earn-withdraw-error"
            role="alert"
            className="text-[13px] font-medium text-rose-400"
          >
            Amount exceeds your rlUSDC balance.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          className="rounded-full"
          disabled={
            !wallet ||
            !isValid ||
            noPosition ||
            overBalance ||
            rlAmountBig <= 0n ||
            withdraw.isPending
          }
          onClick={() => withdraw.mutate(rlAmountAtomic)}
        >
          {withdraw.isPending ? (
            <span className="inline-flex items-center gap-2">
              <RefreshCw className="h-4 w-4 animate-spin" aria-hidden />
              Withdrawing…
            </span>
          ) : (
            'Withdraw'
          )}
        </Button>
      </div>

      {noPosition ? (
        <p className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_55%,transparent)] px-4 py-3 text-sm text-[var(--text-muted)]">
          No deposit yet. Use the Deposit tab first.
        </p>
      ) : null}

      {withdraw.error ? <ErrorBox>{errorMessage(withdraw.error)}</ErrorBox> : null}

      {withdraw.data ? (
        <SuccessBox label="Withdrawal confirmed.">
          <TxLink hash={withdraw.data} variant="pill" label="Polygonscan" />
        </SuccessBox>
      ) : null}
    </div>
  );
}

// ─────────  presentational helpers  ─────────

function ErrorBox({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-200">
      {children}
    </div>
  );
}

function SuccessBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[color-mix(in_srgb,var(--green)_35%,var(--line))] bg-[color-mix(in_srgb,var(--green)_8%,var(--surface))] px-4 py-3 text-sm text-[var(--text)]">
      <span>{label}</span>
      {children}
    </div>
  );
}

function formatUsdcInputFromAtomic(atomic: string): string {
  try {
    const n = BigInt(atomic);
    const whole = n / 1_000_000n;
    const frac = (n % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
    return frac ? `${whole.toString()}.${frac}` : whole.toString();
  } catch {
    return '0';
  }
}

// Deposit & withdraw are on-chain txs (useTxFlow), so wallet/RPC/gas/revert
// errors get the chain-aware formatter — not the backend API formatter.
function errorMessage(err: unknown): string {
  return formatTransactionError(err);
}
