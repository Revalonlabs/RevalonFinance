/**
 * Money is ALWAYS a string of atomic units (6 decimals — USDC standard).
 * Mirrors decimal.Decimal in Go. Never use a JS number for money.
 *
 * Example: "85000000" → 85.000000 USDC
 */
export type AtomicAmount = string;

export const USDC_DECIMALS = 6 as const;
export const USDC_SCALE = 1_000_000n; // 10n ** 6n
export const BPS_SCALE = 10_000n;

/**
 * Format an AtomicAmount (USDC, 6 decimals) into a human display string.
 * `compact: true` strips trailing zeros (1.500000 → 1.5).
 * `decimals` clamps the visible decimal count.
 */
export function formatUSDC(
  atomic: AtomicAmount | bigint,
  opts: { decimals?: number; compact?: boolean; commas?: boolean } = {},
): string {
  const { decimals = 2, compact = false, commas = true } = opts;
  const n = typeof atomic === 'bigint' ? atomic : BigInt(atomic);
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const whole = abs / USDC_SCALE;
  const frac = (abs % USDC_SCALE).toString().padStart(USDC_DECIMALS, '0');
  let fracPart = decimals >= USDC_DECIMALS ? frac : frac.slice(0, decimals);
  if (compact) fracPart = fracPart.replace(/0+$/, '');
  const wholeStr = commas ? whole.toLocaleString('en-US') : whole.toString();
  const out = fracPart.length > 0 ? `${wholeStr}.${fracPart}` : wholeStr;
  return negative ? `-${out}` : out;
}

/** Parse a human input like "12.34" into AtomicAmount string. */
export function parseUSDC(input: string): AtomicAmount {
  const cleaned = input.trim().replace(/,/g, '');
  if (!/^-?\d*(?:\.\d*)?$/.test(cleaned) || cleaned === '' || cleaned === '.') {
    throw new Error(`Invalid USDC amount: ${input}`);
  }
  const negative = cleaned.startsWith('-');
  const body = negative ? cleaned.slice(1) : cleaned;
  const [w = '0', f = ''] = body.split('.');
  const fracPadded = (f + '0'.repeat(USDC_DECIMALS)).slice(0, USDC_DECIMALS);
  const total = BigInt(w) * USDC_SCALE + BigInt(fracPadded || '0');
  return (negative ? -total : total).toString();
}

export function addAtomic(a: AtomicAmount, b: AtomicAmount): AtomicAmount {
  return (BigInt(a) + BigInt(b)).toString();
}

export function subAtomic(a: AtomicAmount, b: AtomicAmount): AtomicAmount {
  return (BigInt(a) - BigInt(b)).toString();
}

export function mulBps(a: AtomicAmount, bps: number): AtomicAmount {
  return ((BigInt(a) * BigInt(bps)) / BPS_SCALE).toString();
}

export function ratioBps(numer: AtomicAmount, denom: AtomicAmount): number {
  const d = BigInt(denom);
  if (d === 0n) return 0;
  return Number((BigInt(numer) * BPS_SCALE) / d);
}

export function isZero(a: AtomicAmount): boolean {
  return BigInt(a) === 0n;
}

export function maxAtomic(a: AtomicAmount, b: AtomicAmount): AtomicAmount {
  return BigInt(a) >= BigInt(b) ? a : b;
}

export function minAtomic(a: AtomicAmount, b: AtomicAmount): AtomicAmount {
  return BigInt(a) <= BigInt(b) ? a : b;
}

/**
 * Parse a decimal exchange-rate string (the Go API exposes the on-chain e18
 * rate downscaled to 6 decimals — see `formatRateE18` in
 * `services/api/internal/lendingpool/service.go:316`) into a bigint scaled by
 * 1e6. So `"1.000119"` → `1_000_119n` and `"2"` → `2_000_000n`.
 *
 * Throws on malformed input. Empty / undefined / "0" return `1_000_000n`
 * (= rate 1.0) so callers don't have to special-case the cold-start case
 * where the pool is brand new and the API hasn't returned a rate yet.
 */
const RATE_SCALE_6DP = 1_000_000n;

export function parseExchangeRate6dp(rate: string | undefined | null): bigint {
  if (rate == null) return RATE_SCALE_6DP;
  const trimmed = rate.trim();
  if (trimmed === '' || trimmed === '0') return RATE_SCALE_6DP;
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid exchange rate: ${rate}`);
  }
  const negative = trimmed.startsWith('-');
  const body = negative ? trimmed.slice(1) : trimmed;
  const [w = '0', f = ''] = body.split('.');
  const fracPadded = (f + '000000').slice(0, 6);
  const total = BigInt(w) * RATE_SCALE_6DP + BigInt(fracPadded || '0');
  return negative ? -total : total;
}

/**
 * Computes the USDC payout for burning `rlUsdcAtomic` rlUSDC at the given
 * exchange rate, matching `RelayLendingPool.withdraw`'s on-chain math:
 *
 *   usdcOut = (rlUsdcAmount * rate) / RATE_PRECISION
 *
 * On-chain `RATE_PRECISION = 1e18`. The Go API exposes the rate as a 6dp
 * decimal string (lossless for the precision the UI ever displays), so we
 * scale by 1e6 here. The relative error vs. the on-chain computation is
 * bounded by `0.5 / 1e6 = 5e-7` of the input — invisible at any USDC
 * display precision the product uses.
 *
 * All math is bigint; never use JS number for money (per CLAUDE.md).
 */
export function withdrawUsdcOutAtomic(
  rlUsdcAtomic: AtomicAmount | bigint,
  rate: string | undefined | null,
): AtomicAmount {
  const amount = typeof rlUsdcAtomic === 'bigint' ? rlUsdcAtomic : BigInt(rlUsdcAtomic);
  const rateScaled = parseExchangeRate6dp(rate);
  return ((amount * rateScaled) / RATE_SCALE_6DP).toString();
}

/**
 * Inverse of `withdrawUsdcOutAtomic` — given a USDC deposit amount and the
 * current exchange rate, returns the rlUSDC that will be minted:
 *
 *   rlUsdcMinted = (usdcAmount * RATE_PRECISION) / rate
 *
 * Mirrors `RelayLendingPool.deposit` (line 129).
 */
export function depositRlUsdcMintedAtomic(
  usdcAtomic: AtomicAmount | bigint,
  rate: string | undefined | null,
): AtomicAmount {
  const amount = typeof usdcAtomic === 'bigint' ? usdcAtomic : BigInt(usdcAtomic);
  const rateScaled = parseExchangeRate6dp(rate);
  if (rateScaled === 0n) {
    throw new Error('depositRlUsdcMintedAtomic: rate must be > 0');
  }
  return ((amount * RATE_SCALE_6DP) / rateScaled).toString();
}
