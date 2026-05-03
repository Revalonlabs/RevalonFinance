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
