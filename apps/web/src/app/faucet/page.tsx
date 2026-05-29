'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  Droplets,
  ExternalLink,
  HandCoins,
  PartyPopper,
  Wallet,
  X,
} from 'lucide-react';
import { usePrivy } from '@privy-io/react-auth';
import { useQueryClient } from '@tanstack/react-query';
import { Portfolio } from '@revalon/sdk';
import { toast } from 'sonner';
import { getClient } from '@/lib/api';
import {
  useFaucetConditions,
  useFaucetStatus,
  useClaimFaucet,
  useMintCtfPositions,
} from '@/hooks/useFaucet';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { track } from '@/lib/analytics';
import { toUserMessage } from '@/lib/api-errors';
import { formatTransactionError } from '@/lib/tx-errors';
import { InfoTip } from '@/components/layout/InfoTip';
import { surfacePremium } from '@/lib/chrome';
import { configuredChainLabel } from '@/lib/network';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

const POL_DECIMALS = 18;

const COPY = {
  page: 'Free test tokens and mock Polymarket positions on Polygon Amoy. Claim stablecoins, mint collateral, then borrow in the app.',
  claimEmpty:
    'Tap claim to mint 1,000 pUSD and 1,000 USDC (6 decimals each). Revalon pays gas — no wallet signature.',
  step2:
    'Sign once per market to mint 100 YES + 100 NO to your wallet (you pay POL gas). Positions show on Portfolio.',
} as const;

function polClaimNote(receipt: {
  polDripped?: boolean;
  polWei?: string;
  polSkipReason?: string;
}): string {
  if (receipt.polDripped && receipt.polWei && receipt.polWei !== '0') {
    return ' POL included.';
  }
  switch (receipt.polSkipReason) {
    case 'already_sufficient':
      return ' POL skipped (sufficient gas).';
    case 'deployer_low':
      return ' POL skipped (faucet low).';
    case 'disabled':
      return ' POL drip off.';
    case 'send_failed':
      return ' POL top-up failed.';
    default:
      return '';
  }
}

function formatPol(wei: string | undefined): string {
  if (!wei || wei === '0') return '0.000';
  try {
    const n = BigInt(wei);
    const whole = n / 10n ** BigInt(POL_DECIMALS);
    const frac = n % 10n ** BigInt(POL_DECIMALS);
    const fracStr = frac.toString().padStart(POL_DECIMALS, '0').slice(0, 3);
    return `${whole.toString()}.${fracStr}`;
  } catch {
    return '0.000';
  }
}

function useCountdown(deadlineSecs: number | undefined): string {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    if (!deadlineSecs) return;
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1_000);
    return () => clearInterval(id);
  }, [deadlineSecs]);
  if (!deadlineSecs) return '';
  const remain = Math.max(0, deadlineSecs - now);
  if (remain === 0) return 'Ready';
  const h = Math.floor(remain / 3600);
  const m = Math.floor((remain % 3600) / 60);
  const s = remain % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export default function FaucetPage() {
  const wallet = useWalletAddress();
  const { ready, authenticated, login } = usePrivy();
  const conditions = useFaucetConditions();
  const status = useFaucetStatus(wallet);
  const claim = useClaimFaucet();
  const mintCtf = useMintCtfPositions(wallet);

  const [mintedConditions, setMintedConditions] = useState<Record<string, string>>({});
  const [completeDismissed, setCompleteDismissed] = useState(false);

  useEffect(() => {
    track.faucetViewed({ wallet_prefix: wallet ? wallet.slice(0, 10) : 'anon' });
  }, [wallet]);

  const cooldown = useCountdown(status.data?.cooldownUntil || undefined);
  const onCooldown = (status.data?.cooldownSeconds ?? 0) > 0;
  const enabled = status.data?.enabled !== false;
  const hasPusd = BigInt(status.data?.balancePusdAtomic ?? '0') > 0n;
  const hasUsdc = BigInt(status.data?.balanceUsdcAtomic ?? '0') > 0n;
  const step1Done = hasPusd && hasUsdc;
  const showEmptyHint =
    Boolean(wallet) && enabled && !onCooldown && !hasPusd && !hasUsdc && !claim.isPending;

  const allowlistedConditions = conditions.data?.markets ?? status.data?.markets ?? [];

  const mintedCount = Object.keys(mintedConditions).length;
  // Both onboarding steps are done: stablecoins claimed AND at least one mock
  // position minted this session. This is the "aha" — they now have collateral
  // to borrow against. Celebrate it and guide them to the payoff (portfolio).
  const journeyComplete = step1Done && mintedCount > 0;

  return (
    <TooltipProvider delayDuration={200}>
      <div className="mx-auto w-full max-w-2xl space-y-6 pb-12">
        {journeyComplete && !completeDismissed ? (
          <JourneyComplete
            wallet={wallet}
            mintedCount={mintedCount}
            onDismiss={() => setCompleteDismissed(true)}
          />
        ) : null}

        <header className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="eyebrow">Testnet</p>
              <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text)] sm:text-3xl">
                <Droplets className="h-6 w-6 shrink-0 text-[var(--green)]" aria-hidden />
                Faucet
                <InfoTip label="About this faucet" content={COPY.page} />
              </h1>
              <p className="text-sm text-[var(--text-muted)]">{configuredChainLabel()} · 2 steps</p>
            </div>
          </div>
          <MetaHints />
        </header>

        <FaucetStepNav step1Complete={step1Done} />

        {!enabled ? (
          <Alert tone="warning">
            <p className="text-xs">Test faucet is unavailable on mainnet.</p>
          </Alert>
        ) : null}

        <Card className={clsx(surfacePremium, 'overflow-hidden')}>
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 border-b border-[var(--line)] py-4">
            <CardTitle className="text-base font-semibold">Stablecoins</CardTitle>
            {wallet ? <WalletLink address={wallet} /> : null}
          </CardHeader>

          <CardContent className="space-y-5 pt-5">
            <div className="grid gap-2 sm:grid-cols-3">
              <BalanceCard
                symbol="pUSD"
                value={
                  <Money
                    atomic={status.data?.balancePusdAtomic}
                    symbol="pUSD"
                    decimals={2}
                    variant="display"
                  />
                }
              />
              <BalanceCard
                symbol="USDC"
                value={
                  <Money
                    atomic={status.data?.balanceUsdcAtomic}
                    symbol="USDC"
                    decimals={2}
                    variant="display"
                  />
                }
              />
              <BalanceCard
                symbol="POL"
                value={
                  <span className="font-semibold tabular-nums tracking-tight text-[clamp(1.1rem,2vw,1.5rem)] text-[var(--text)]">
                    {formatPol(status.data?.balancePolWei)}
                  </span>
                }
              />
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              {ready && !authenticated ? (
                <Button size="default" onClick={() => login()}>
                  <Wallet className="mr-2 h-4 w-4" aria-hidden />
                  Sign in
                </Button>
              ) : showEmptyHint || onCooldown ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <Button
                        disabled={!wallet || claim.isPending || onCooldown || !enabled}
                        onClick={() => wallet && claim.mutate(wallet)}
                      >
                        {claim.isPending
                          ? 'Sending…'
                          : onCooldown
                            ? `Wait ${cooldown}`
                            : 'Claim pUSD + USDC'}
                      </Button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {onCooldown ? `Next claim in ${cooldown}.` : COPY.claimEmpty}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <Button
                  disabled={!wallet || claim.isPending || onCooldown || !enabled}
                  onClick={() => wallet && claim.mutate(wallet)}
                >
                  {claim.isPending
                    ? 'Sending…'
                    : onCooldown
                      ? `Wait ${cooldown}`
                      : 'Claim pUSD + USDC'}
                </Button>
              )}
              {onCooldown && !claim.isPending ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                  <Clock className="h-3.5 w-3.5" aria-hidden />
                  <span className="mono">{cooldown}</span>
                </span>
              ) : null}
              {claim.data ? (
                <Button variant="ghost" size="sm" asChild>
                  <Link href="/portfolio" className="gap-1">
                    Portfolio
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </Button>
              ) : null}
            </div>

            {claim.error ? <Alert tone="error">{toUserMessage(claim.error)}</Alert> : null}
            {claim.data ? (
              <Alert tone="success">
                <p className="text-xs">
                  Sent ({claim.data.txHashes.length} tx
                  {claim.data.txHashes.length === 1 ? '' : 's'}){polClaimNote(claim.data)}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {claim.data.txHashes.map((tx) => (
                    <TxChip key={tx} hash={tx} />
                  ))}
                </div>
              </Alert>
            ) : null}
          </CardContent>
        </Card>

        <Card id="step-2" className={clsx(surfacePremium, 'scroll-mt-8 overflow-hidden')}>
          <CardHeader className="flex flex-row items-center gap-2 space-y-0 border-b border-[var(--line)] py-4">
            <CardTitle className="text-base font-semibold">Mock positions</CardTitle>
            <InfoTip label="Step 2 details" content={COPY.step2} />
          </CardHeader>

          <CardContent className="space-y-3 pt-5">
            {conditions.isLoading ? (
              <p className="text-xs text-[var(--text-faint)]">Loading markets…</p>
            ) : null}
            {conditions.error ? (
              <Alert tone="error">{toUserMessage(conditions.error)}</Alert>
            ) : null}
            {!conditions.isLoading && allowlistedConditions.length === 0 ? (
              <Alert tone="warning">
                <p className="text-xs">
                  No markets yet. Add allowlisted conditions in{' '}
                  <Link href="/admin" className="font-medium underline underline-offset-2">
                    Admin
                  </Link>
                  .
                </p>
              </Alert>
            ) : null}

            <ul className="grid gap-2">
              {allowlistedConditions.map((m) => {
                const txHash = mintedConditions[m.conditionId];
                const minted = !!txHash;
                return (
                  <li
                    key={m.conditionId}
                    className={clsx(
                      'flex flex-col gap-3 rounded-lg border px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:py-2.5',
                      minted
                        ? 'border-[color-mix(in_srgb,var(--green)_35%,transparent)] bg-[color-mix(in_srgb,var(--green)_6%,var(--bg-elevated))]'
                        : 'border-[var(--line)] bg-[var(--surface)]',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium leading-snug text-[var(--text)] sm:truncate">
                        {m.title}
                      </p>
                      {txHash ? (
                        <div className="mt-1">
                          <TxChip hash={txHash} />
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[10px] text-[var(--text-faint)]">
                          100 YES · 100 NO
                        </p>
                      )}
                    </div>
                    <Button
                      variant={minted ? 'secondary' : 'default'}
                      size="sm"
                      className="w-full shrink-0 sm:w-auto"
                      disabled={!authenticated || mintCtf.isPending || minted}
                      onClick={async () => {
                        try {
                          const txHash = await mintCtf.mintAsync({
                            conditionId: m.conditionId as `0x${string}`,
                            yesAtomic: m.yesAtomic,
                            noAtomic: m.noAtomic,
                          });
                          setMintedConditions((prev) => ({
                            ...prev,
                            [m.conditionId]: txHash,
                          }));
                        } catch (err) {
                          toast.error('Mint failed', {
                            description: formatTransactionError(err),
                          });
                        }
                      }}
                    >
                      {minted ? (
                        <>
                          <CheckCircle2
                            className="mr-1 h-3.5 w-3.5 text-[var(--green)]"
                            aria-hidden
                          />
                          Done
                        </>
                      ) : mintCtf.isPending ? (
                        '…'
                      ) : (
                        'Mint'
                      )}
                    </Button>
                  </li>
                );
              })}
            </ul>

            {mintCtf.error ? (
              <Alert tone="error">{formatTransactionError(mintCtf.error)}</Alert>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </TooltipProvider>
  );
}

function MetaHints() {
  return (
    <p className="text-xs text-[var(--text-faint)]">Gas covered by Revalon · 24h claim cooldown</p>
  );
}

/** Seconds before we softly redirect to the portfolio (cancellable). */
const REDIRECT_SECONDS = 7;

/**
 * Onboarding payoff. Shown once the trader has both claimed stablecoins and
 * minted a position. We pre-warm the /portfolio route + its data so the landing
 * is instant and already shows the new balances (no spinner = the real "aha"),
 * then offer a gentle, cancellable auto-redirect plus a manual CTA. Auto-redirect
 * preserves agency: power users can "Stay here" to mint the remaining markets.
 */
function JourneyComplete({
  wallet,
  mintedCount,
  onDismiss,
}: {
  wallet: string | undefined;
  mintedCount: number;
  onDismiss: () => void;
}) {
  const router = useRouter();
  const qc = useQueryClient();
  const [seconds, setSeconds] = useState(REDIRECT_SECONDS);
  const [paused, setPaused] = useState(false);

  // Warm destinations so the landing is instant with fresh post-mint data.
  useEffect(() => {
    router.prefetch('/portfolio');
    router.prefetch('/borrow');
    if (wallet) {
      void qc.prefetchQuery({
        queryKey: ['portfolio', wallet],
        queryFn: () => Portfolio.getPortfolio(getClient(), wallet),
      });
    }
  }, [router, qc, wallet]);

  useEffect(() => {
    if (paused) return undefined;
    if (seconds <= 0) {
      router.push('/portfolio');
      return undefined;
    }
    const id = setTimeout(() => setSeconds((s) => s - 1), 1_000);
    return () => clearTimeout(id);
  }, [seconds, paused, router]);

  return (
    <Card
      className={clsx(
        surfacePremium,
        'relative overflow-hidden border-[color-mix(in_srgb,var(--green)_40%,transparent)]',
      )}
    >
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="absolute right-3 top-3 rounded-md p-1 text-[var(--text-faint)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--text)]"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
      <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3 pr-6 sm:pr-0">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--green)_15%,transparent)]">
            <PartyPopper className="h-5 w-5 text-[var(--green)]" aria-hidden />
          </span>
          <div className="space-y-1">
            <p className="text-base font-semibold text-[var(--text)]">You&apos;re all set</p>
            <p className="text-sm text-[var(--text-muted)]">
              Test funds claimed and {mintedCount} position{mintedCount === 1 ? '' : 's'} minted.
              Borrow against your collateral or view your portfolio.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-stretch gap-2 sm:min-w-[11rem] sm:items-stretch">
          <Button onClick={() => router.push('/borrow?from=faucet')} className="gap-1.5">
            <HandCoins className="h-4 w-4" aria-hidden />
            Borrow now
          </Button>
          <Button variant="secondary" onClick={() => router.push('/portfolio')} className="gap-1.5">
            View portfolio
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Button>
          {paused ? (
            <span className="text-center text-xs text-[var(--text-faint)] sm:text-right">
              Auto-redirect paused
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setPaused(true)}
              className="text-center text-xs text-[var(--text-faint)] transition-colors hover:text-[var(--text-muted)] sm:text-right"
            >
              Redirecting in {seconds}s · Stay here
            </button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

type StepState = 'done' | 'current' | 'upcoming';

function FaucetStepNav({ step1Complete }: { step1Complete: boolean }) {
  const step1: StepState = step1Complete ? 'done' : 'current';
  const step2: StepState = step1Complete ? 'current' : 'upcoming';

  return (
    <nav className="flex flex-wrap items-center gap-1.5" aria-label="Faucet steps">
      <StepPill label="Stablecoins" state={step1} />
      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-faint)]/60" aria-hidden />
      <StepPill label="Positions" state={step2} />
    </nav>
  );
}

function StepPill({ label, state }: { label: string; state: StepState }) {
  return (
    <Badge
      variant={state === 'done' ? 'success' : 'default'}
      className={clsx(
        'gap-1.5 rounded-full px-3 py-1 text-xs font-medium normal-case tracking-normal',
        state === 'current' &&
          'border-[var(--line)] bg-[var(--surface)] text-[var(--text)] shadow-[0_1px_2px_color-mix(in_srgb,var(--text)_6%,transparent)]',
        state === 'upcoming' &&
          'border-transparent bg-transparent text-[var(--text-faint)] shadow-none',
      )}
    >
      {state === 'done' ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden /> : null}
      {label}
    </Badge>
  );
}

function BalanceCard({ symbol, value }: { symbol: string; value: ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2.5">
      <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
        {symbol}
      </p>
      <div className="mt-1 min-h-[1.75rem]">{value}</div>
    </div>
  );
}

function WalletLink({ address }: { address: string }) {
  return (
    <Link
      href={`https://amoy.polygonscan.com/address/${address}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] px-2 py-1 text-[10px] text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
    >
      <span className="mono">
        {address.slice(0, 6)}…{address.slice(-4)}
      </span>
      <ExternalLink className="h-3 w-3 opacity-60" aria-hidden />
    </Link>
  );
}

function TxChip({ hash }: { hash: string }) {
  return (
    <Link
      href={`https://amoy.polygonscan.com/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded border border-[var(--line)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <span className="mono">{hash.slice(0, 8)}…</span>
      <ExternalLink className="h-2.5 w-2.5" aria-hidden />
    </Link>
  );
}

function Alert({ tone, children }: { tone: 'success' | 'error' | 'warning'; children: ReactNode }) {
  const styles = {
    success:
      'border-[color-mix(in_srgb,var(--green)_35%,transparent)] bg-[color-mix(in_srgb,var(--green)_8%,var(--bg-elevated))]',
    error:
      'border-[color-mix(in_srgb,#F43F5E_35%,transparent)] bg-[color-mix(in_srgb,#F43F5E_8%,var(--bg-elevated))]',
    warning:
      'border-[color-mix(in_srgb,#ef9f27_40%,transparent)] bg-[color-mix(in_srgb,#ef9f27_8%,var(--bg-elevated))]',
  }[tone];

  return (
    <div className={clsx('rounded-lg border px-3 py-2 text-sm text-[var(--text)]', styles)}>
      {children}
    </div>
  );
}
