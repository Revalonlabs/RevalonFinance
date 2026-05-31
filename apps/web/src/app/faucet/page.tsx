'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { CheckCircle2, ChevronRight, Clock, Droplets, ExternalLink, Wallet } from 'lucide-react';
import { usePrivy } from '@privy-io/react-auth';
import { toast } from 'sonner';
import {
  useFaucetConditions,
  useFaucetStatus,
  useClaimFaucet,
  useMintCtfPositions,
} from '@/hooks/useFaucet';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { FaucetBorrowDock } from '@/components/FaucetBorrowDock';
import { FaucetBorrowPrompt } from '@/components/FaucetBorrowPrompt';
import { formatUSDC } from '@revalon/types';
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
    'Tap claim to mint 1,000 pUSD (borrow / repay / earn) and 1,000 test USDC (Kalshi later). Revalon pays gas — no wallet signature.',
  stablecoinNote:
    'pUSD is the settlement token for Polymarket loans on testnet. Test USDC is separate and not used to borrow or repay.',
  step2:
    'Sign once per market to mint YES + NO collateral to your wallet. One market is enough to borrow the 100 USDC minimum.',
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

function formatCompactUsdc(atomic: string | undefined): string {
  if (!atomic) return '0';
  try {
    const n = BigInt(atomic);
    const whole = n / 1_000_000n;
    const frac = n % 1_000_000n;
    if (frac === 0n) return whole.toLocaleString();
    return `${whole}.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`;
  } catch {
    return '0';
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
  const journeyComplete = step1Done && mintedCount > 0;
  const showBorrowDock = journeyComplete && !completeDismissed;

  return (
    <TooltipProvider delayDuration={200}>
      <div
        className={clsx(
          'mx-auto w-full max-w-2xl space-y-4',
          showBorrowDock
            ? 'pb-[calc(7.5rem+3.25rem+env(safe-area-inset-bottom))] md:pb-24'
            : 'pb-8',
        )}
      >
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <Droplets className="h-5 w-5 shrink-0 text-[var(--green)]" aria-hidden />
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text)] sm:text-2xl">
              Faucet
            </h1>
            <InfoTip label="About this faucet" content={COPY.page} />
          </div>
          <FaucetStepNav step1Complete={step1Done} />
        </header>
        <p className="text-[11px] text-[var(--text-faint)]">
          {configuredChainLabel()} · Gas covered · 24h cooldown
        </p>

        {!enabled ? (
          <Alert tone="warning">
            <p className="text-xs">Test faucet is unavailable on mainnet.</p>
          </Alert>
        ) : null}

        <Card className={clsx(surfacePremium, 'overflow-hidden')}>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-b border-[var(--line)] px-4 py-3">
            <CardTitle className="text-sm font-semibold">Stablecoins</CardTitle>
            {wallet ? <WalletLink address={wallet} /> : null}
          </CardHeader>

          <CardContent className="space-y-3 px-4 py-3">
            <p className="text-xs leading-relaxed text-[var(--text-faint)]">
              {COPY.stablecoinNote}
            </p>
            {step1Done ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--text-muted)]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--green)]" aria-hidden />
                <span className="tabular-nums text-[var(--text)]">
                  {formatCompactUsdc(status.data?.balancePusdAtomic)} pUSD
                </span>
                <span className="text-[var(--text-faint)]">·</span>
                <span className="tabular-nums text-[var(--text)]">
                  {formatCompactUsdc(status.data?.balanceUsdcAtomic)} USDC
                </span>
                <span className="text-[var(--text-faint)]">·</span>
                <span className="tabular-nums text-[var(--text)]">
                  {formatPol(status.data?.balancePolWei)} POL
                </span>
                {onCooldown ? (
                  <>
                    <span className="text-[var(--text-faint)]">·</span>
                    <span className="inline-flex items-center gap-1 text-xs">
                      <Clock className="h-3 w-3" aria-hidden />
                      <span className="mono">{cooldown}</span>
                    </span>
                  </>
                ) : null}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  <BalanceChip symbol="pUSD" atomic={status.data?.balancePusdAtomic} />
                  <BalanceChip symbol="USDC" atomic={status.data?.balanceUsdcAtomic} />
                  <BalanceChip symbol="POL" display={formatPol(status.data?.balancePolWei)} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {ready && !authenticated ? (
                    <Button size="sm" onClick={() => login()}>
                      <Wallet className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                      Sign in
                    </Button>
                  ) : showEmptyHint || onCooldown ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex">
                          <Button
                            size="sm"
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
                      size="sm"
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
                </div>
              </>
            )}

            {claim.error ? <Alert tone="error">{toUserMessage(claim.error)}</Alert> : null}
            {claim.data ? (
              <Alert tone="success" compact>
                <p className="text-xs">
                  Sent ({claim.data.txHashes.length} tx
                  {claim.data.txHashes.length === 1 ? '' : 's'}){polClaimNote(claim.data)}
                </p>
              </Alert>
            ) : null}
          </CardContent>
        </Card>

        <Card id="step-2" className={clsx(surfacePremium, 'scroll-mt-6 overflow-hidden')}>
          <CardHeader className="flex flex-row items-center gap-2 space-y-0 border-b border-[var(--line)] px-4 py-3">
            <CardTitle className="text-sm font-semibold">Mock positions</CardTitle>
            <InfoTip label="Step 2 details" content={COPY.step2} />
            {mintedCount > 0 ? (
              <Badge variant="success" className="ml-auto rounded-full px-2 py-0 text-[10px]">
                {mintedCount} minted
              </Badge>
            ) : null}
          </CardHeader>

          <CardContent className="space-y-2 px-3 py-3">
            {!step1Done ? (
              <p className="px-1 text-xs text-[var(--text-faint)]">Claim stablecoins first.</p>
            ) : null}

            {conditions.isLoading ? (
              <p className="px-1 text-xs text-[var(--text-faint)]">Loading markets…</p>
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

            <ul className="divide-y divide-[var(--line)] rounded-lg border border-[var(--line)]">
              {allowlistedConditions.map((m) => {
                const txHash = mintedConditions[m.conditionId];
                const minted = !!txHash;
                return (
                  <li
                    key={m.conditionId}
                    className={clsx(
                      'flex items-center gap-2 px-2.5 py-2 sm:gap-3 sm:px-3',
                      minted && 'bg-[color-mix(in_srgb,var(--green)_5%,var(--bg-elevated))]',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[var(--text)]">{m.title}</p>
                      <p className="text-[10px] text-[var(--text-faint)]">
                        {minted ? (
                          <TxChip hash={txHash} />
                        ) : (
                          `${formatUSDC(m.yesAtomic, { decimals: 0, commas: false })} YES · ${formatUSDC(m.noAtomic, { decimals: 0, commas: false })} NO`
                        )}
                      </p>
                    </div>
                    <Button
                      variant={minted ? 'secondary' : 'default'}
                      size="sm"
                      className="h-8 shrink-0 rounded-full px-3 text-xs"
                      disabled={!authenticated || !step1Done || mintCtf.isPending || minted}
                      onClick={async () => {
                        try {
                          const hash = await mintCtf.mintAsync({
                            conditionId: m.conditionId as `0x${string}`,
                            yesAtomic: m.yesAtomic,
                            noAtomic: m.noAtomic,
                          });
                          setMintedConditions((prev) => ({
                            ...prev,
                            [m.conditionId]: hash,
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

            {journeyComplete && !completeDismissed ? (
              <FaucetBorrowPrompt
                mintedCount={mintedCount}
                density="inline"
                onDismiss={() => setCompleteDismissed(true)}
              />
            ) : null}

            {mintCtf.error ? (
              <Alert tone="error">{formatTransactionError(mintCtf.error)}</Alert>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {showBorrowDock ? (
        <FaucetBorrowDock
          mintedCount={mintedCount}
          wallet={wallet}
          onDismiss={() => setCompleteDismissed(true)}
        />
      ) : null}
    </TooltipProvider>
  );
}

type StepState = 'done' | 'current' | 'upcoming';

function FaucetStepNav({ step1Complete }: { step1Complete: boolean }) {
  const step1: StepState = step1Complete ? 'done' : 'current';
  const step2: StepState = step1Complete ? 'current' : 'upcoming';

  return (
    <nav className="flex items-center gap-1" aria-label="Faucet steps">
      <StepPill label="Stablecoins" state={step1} />
      <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-faint)]/60" aria-hidden />
      <StepPill label="Positions" state={step2} />
    </nav>
  );
}

function StepPill({ label, state }: { label: string; state: StepState }) {
  return (
    <Badge
      variant={state === 'done' ? 'success' : 'default'}
      className={clsx(
        'gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium normal-case tracking-normal',
        state === 'current' && 'border-[var(--line)] bg-[var(--surface)] text-[var(--text)]',
        state === 'upcoming' &&
          'border-transparent bg-transparent text-[var(--text-faint)] shadow-none',
      )}
    >
      {state === 'done' ? <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden /> : null}
      {label}
    </Badge>
  );
}

function BalanceChip({
  symbol,
  atomic,
  display,
}: {
  symbol: string;
  atomic?: string;
  display?: string;
}) {
  return (
    <div className="rounded-md border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5 text-center">
      <p className="text-[9px] font-medium uppercase tracking-wider text-[var(--text-faint)]">
        {symbol}
      </p>
      <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-[var(--text)]">
        {display ??
          (atomic ? <Money atomic={atomic} symbol={symbol} decimals={2} variant="stat" /> : '0')}
      </p>
    </div>
  );
}

function WalletLink({ address }: { address: string }) {
  return (
    <Link
      href={`https://amoy.polygonscan.com/address/${address}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
    >
      <span className="mono">
        {address.slice(0, 6)}…{address.slice(-4)}
      </span>
      <ExternalLink className="h-2.5 w-2.5 opacity-60" aria-hidden />
    </Link>
  );
}

function TxChip({ hash }: { hash: string }) {
  return (
    <Link
      href={`https://amoy.polygonscan.com/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-0.5 text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <span className="mono">{hash.slice(0, 8)}…</span>
      <ExternalLink className="h-2.5 w-2.5" aria-hidden />
    </Link>
  );
}

function Alert({
  tone,
  compact,
  children,
}: {
  tone: 'success' | 'error' | 'warning';
  compact?: boolean;
  children: ReactNode;
}) {
  const styles = {
    success:
      'border-[color-mix(in_srgb,var(--green)_35%,transparent)] bg-[color-mix(in_srgb,var(--green)_8%,var(--bg-elevated))]',
    error:
      'border-[color-mix(in_srgb,#F43F5E_35%,transparent)] bg-[color-mix(in_srgb,#F43F5E_8%,var(--bg-elevated))]',
    warning:
      'border-[color-mix(in_srgb,#ef9f27_40%,transparent)] bg-[color-mix(in_srgb,#ef9f27_8%,var(--bg-elevated))]',
  }[tone];

  return (
    <div
      className={clsx(
        'rounded-lg border text-sm text-[var(--text)]',
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2',
        styles,
      )}
    >
      {children}
    </div>
  );
}
