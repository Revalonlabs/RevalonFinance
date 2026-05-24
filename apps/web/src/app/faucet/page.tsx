'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Droplets, ExternalLink } from 'lucide-react';
import { usePrivy } from '@privy-io/react-auth';
import {
  useFaucetMarkets,
  useFaucetStatus,
  useClaimFaucet,
  useMintCtfPositions,
} from '@/hooks/useFaucet';
import { useWalletAddress } from '@/hooks/useWallet';
import { Money } from '@/components/Money';
import { track } from '@/lib/analytics';
import { Button } from '@/components/ui/button';

const POL_DECIMALS = 18;

function polClaimNote(receipt: {
  polDripped?: boolean;
  polWei?: string;
  polSkipReason?: string;
}): string {
  if (receipt.polDripped && receipt.polWei && receipt.polWei !== '0') {
    return ' including a POL gas top-up.';
  }
  switch (receipt.polSkipReason) {
    case 'already_sufficient':
      return ' POL top-up skipped — your wallet already has enough gas for minting.';
    case 'deployer_low':
      return ' POL top-up skipped — faucet deployer is low on POL (ask an admin to fund it).';
    case 'disabled':
      return ' POL drip is disabled on this environment.';
    case 'send_failed':
      return ' POL top-up failed to broadcast — try again or fund POL from another source.';
    default:
      return '.';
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
  if (remain === 0) return 'Ready to claim again';
  const h = Math.floor(remain / 3600);
  const m = Math.floor((remain % 3600) / 60);
  const s = remain % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export default function FaucetPage() {
  const wallet = useWalletAddress();
  const { ready, authenticated, login } = usePrivy();
  const markets = useFaucetMarkets();
  const status = useFaucetStatus(wallet);
  const claim = useClaimFaucet();
  const mintCtf = useMintCtfPositions(wallet);

  const [mintedMarkets, setMintedMarkets] = useState<Record<string, string>>({});

  useEffect(() => {
    if (wallet) track.faucetViewed({ wallet_prefix: wallet.slice(0, 10) });
    else track.faucetViewed({ wallet_prefix: 'anon' });
  }, [wallet]);

  const cooldown = useCountdown(status.data?.cooldownUntil || undefined);
  const onCooldown = (status.data?.cooldownSeconds ?? 0) > 0;
  const enabled = status.data?.enabled !== false;
  const hasPusd = BigInt(status.data?.balancePusdAtomic ?? '0') > 0n;
  const hasUsdc = BigInt(status.data?.balanceUsdcAtomic ?? '0') > 0n;
  const claimLabel = claim.isPending
    ? 'Sending pUSD + USDC…'
    : onCooldown
      ? 'On cooldown'
      : hasPusd && hasUsdc
        ? 'Claim both again later'
        : 'Claim both pUSD + USDC';

  const allowlistedMarkets = markets.data?.markets ?? status.data?.markets ?? [];

  return (
    <div className="space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-semibold tracking-tight text-[var(--text)]">
            <Droplets className="h-8 w-8 shrink-0 text-emerald-300/90" aria-hidden />
            Testnet faucet
          </h1>
          <p className="mt-1 text-revalon-300/80 max-w-2xl">
            Claim free test pUSD, USDC, and POL gas. Then mint mock Polymarket YES/NO positions for
            each allowlisted market. Everything is free, on Polygon Amoy, and resets every 24 hours.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-700/15 px-3 py-1.5 text-xs text-emerald-300">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Gas covered by Revalon
        </span>
      </header>

      {!enabled && (
        <div className="card card-padded border-yellow-500/30 bg-yellow-900/10">
          <h2 className="text-lg font-semibold text-yellow-300">
            Faucet is disabled on this environment
          </h2>
          <p className="text-sm text-yellow-200/80 mt-1">
            On mainnet you bring your own USDC + Polymarket positions — there is no faucet to claim
            from.
          </p>
        </div>
      )}

      {/* ── Stablecoin claim panel ─────────────────────────────────── */}
      <section className="card card-padded space-y-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-xl font-semibold text-[var(--text)]">
              Step 1 — Get your test stablecoins
            </h2>
            <p className="mt-1 text-sm text-revalon-300/80">
              We check your pUSD and USDC balances, then claim both test stablecoins once per 24h. A
              small POL gas top-up is included when needed.
            </p>
          </div>
          {wallet && (
            <Link
              href={`https://amoy.polygonscan.com/address/${wallet}`}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-revalon-300/70 mono hover:text-revalon-200"
            >
              {wallet.slice(0, 8)}…{wallet.slice(-6)} ↗
            </Link>
          )}
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <BalanceTile
            label="pUSD"
            tooltip="Polymarket collateral + lending pool settlement asset"
            value={<Money atomic={status.data?.balancePusdAtomic} symbol="pUSD" decimals={2} />}
            symbol="pUSD"
          />
          <BalanceTile
            label="USDC"
            tooltip="Kalshi 20% security deposit asset"
            value={<Money atomic={status.data?.balanceUsdcAtomic} symbol="USDC" decimals={2} />}
            symbol="USDC"
          />
          <BalanceTile
            label="POL"
            tooltip="Native gas token on Polygon Amoy"
            value={<span className="mono">{formatPol(status.data?.balancePolWei)} POL</span>}
            symbol="POL"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {ready && !authenticated ? (
            <Button onClick={() => login()}>Sign in to claim</Button>
          ) : (
            <Button
              disabled={!wallet || claim.isPending || onCooldown || !enabled}
              onClick={() => wallet && claim.mutate(wallet)}
            >
              {claimLabel}
            </Button>
          )}
          {onCooldown && (
            <span className="text-sm text-revalon-300/80">
              Next claim in <span className="mono">{cooldown}</span>
            </span>
          )}
          {claim.data && (
            <Button variant="ghost" asChild>
              <Link href="/portfolio">See your portfolio →</Link>
            </Button>
          )}
        </div>

        {claim.error ? (
          <div className="text-sm text-rose-300/90">
            Claim failed: {claim.error instanceof Error ? claim.error.message : 'unknown error'}
          </div>
        ) : null}

        {claim.data && (
          <div className="rounded-lg border border-revalon-line/70 bg-revalon-card/50 p-4 space-y-2">
            <div className="text-sm text-emerald-300">
              pUSD + USDC sent — {claim.data.txHashes.length} transaction
              {claim.data.txHashes.length === 1 ? '' : 's'} confirmed
              {polClaimNote(claim.data)}
            </div>
            <div className="flex flex-wrap gap-2">
              {claim.data.txHashes.map((tx) => (
                <Link
                  key={tx}
                  href={`https://amoy.polygonscan.com/tx/${tx}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs mono text-revalon-200 hover:text-[var(--text)]"
                >
                  {tx.slice(0, 10)}… ↗
                </Link>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ── Per-market CTF claim panel ──────────────────────────────── */}
      <section id="step-2" className="card card-padded space-y-5 scroll-mt-8">
        <div>
          <h2 className="text-xl font-semibold text-[var(--text)]">
            Step 2 — Mint mock Polymarket positions
          </h2>
          <p className="mt-1 text-sm text-revalon-300/80">
            Each click mints 100 YES + 100 NO ERC-1155 tokens to your wallet, paid with the POL we
            just dripped. These show up as floor on{' '}
            <Link href="/portfolio" className="underline hover:text-revalon-200">
              your portfolio
            </Link>{' '}
            and unlock borrow power.
          </p>
        </div>

        {markets.isLoading && (
          <div className="text-sm text-revalon-300/70">Loading allowlisted markets…</div>
        )}
        {markets.error ? (
          <div className="text-sm text-rose-300/80">
            Could not load markets:{' '}
            {markets.error instanceof Error ? markets.error.message : 'unknown'}
          </div>
        ) : null}

        {!markets.isLoading && allowlistedMarkets.length === 0 && (
          <div className="rounded-lg border border-yellow-500/30 bg-yellow-900/10 p-4 text-sm text-yellow-200/90">
            No markets in the allowlist yet. An admin must add a market first via{' '}
            <Link href="/admin" className="underline">
              Admin → Add market
            </Link>{' '}
            before you can claim CTF positions.
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-3">
          {allowlistedMarkets.map((m) => {
            const txHash = mintedMarkets[m.conditionId];
            return (
              <div
                key={m.conditionId}
                className="rounded-xl border border-revalon-line/70 bg-revalon-card/50 p-4 flex flex-col gap-3"
              >
                <div>
                  <div className="text-[var(--text)] font-medium">{m.title}</div>
                  <div className="mono text-xs text-revalon-300/60 mt-1">
                    {m.conditionId.slice(0, 18)}…
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs text-revalon-300/80">
                  <span>
                    100 <span className="text-emerald-300">YES</span> + 100{' '}
                    <span className="text-rose-300">NO</span>
                  </span>
                  {txHash && (
                    <Link
                      href={`https://amoy.polygonscan.com/tx/${txHash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mono text-revalon-200 hover:text-[var(--text)]"
                    >
                      {txHash.slice(0, 10)}… ↗
                    </Link>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!authenticated || mintCtf.isPending || !!txHash}
                  onClick={async () => {
                    try {
                      const hash = await mintCtf.mintAsync({
                        conditionId: m.conditionId as `0x${string}`,
                        yesAtomic: m.yesAtomic,
                        noAtomic: m.noAtomic,
                      });
                      setMintedMarkets((prev) => ({ ...prev, [m.conditionId]: hash }));
                    } catch {
                      // wagmi surfaces the error via mintCtf.error; the button
                      // re-enables automatically.
                    }
                  }}
                >
                  {txHash
                    ? 'Minted ✓'
                    : !authenticated
                      ? 'Sign in to mint'
                      : mintCtf.isPending
                        ? 'Minting…'
                        : 'Claim 100 YES + 100 NO'}
                </Button>
              </div>
            );
          })}
        </div>

        {mintCtf.error ? (
          <div className="text-sm text-rose-300/80">
            Mint failed: {mintCtf.error instanceof Error ? mintCtf.error.message : 'unknown'}
          </div>
        ) : null}
      </section>

      {/* ── Onward CTAs ────────────────────────────────────────────── */}
      <section className="grid md:grid-cols-3 gap-4">
        <NextCard
          title="See your borrow base"
          body="Refresh portfolio to detect your new YES/NO pairs and see how much USDC you can borrow."
          href="/portfolio"
        />
        <NextCard
          title="Open a loan"
          body="Pick a principal + maturity, get a signed quote, and submit on-chain."
          href="/borrow"
        />
        <NextCard
          title="Earn yield as a lender"
          body="Deposit pUSD into the pool to earn origination fees from borrowers."
          href="/earn"
        />
      </section>
    </div>
  );
}

function BalanceTile({
  label,
  tooltip,
  value,
  symbol,
}: {
  label: string;
  tooltip: string;
  value: React.ReactNode;
  symbol: string;
}) {
  return (
    <div className="rounded-xl border border-revalon-line/70 bg-revalon-card/50 p-4">
      <div className="text-xs text-revalon-300/70 uppercase tracking-wider" title={tooltip}>
        {label}
      </div>
      <div className="text-[var(--text)] text-lg mt-1">{value}</div>
      <div className="text-[10px] text-revalon-300/50 mt-1">{symbol} balance</div>
    </div>
  );
}

function NextCard({ title, body, href }: { title: string; body: string; href: string }) {
  return (
    <Button variant="secondary" asChild className="h-auto p-0 font-normal shadow-none">
      <Link
        href={href}
        className="card card-padded block text-left transition-colors hover:border-revalon-500/50"
      >
        <h3 className="flex items-center gap-1.5 text-base font-semibold text-[var(--text)]">
          {title}
          <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden />
        </h3>
        <p className="mt-1 text-sm text-revalon-300/80">{body}</p>
      </Link>
    </Button>
  );
}
