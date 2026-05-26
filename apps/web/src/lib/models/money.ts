/**
 * Money — immutable atomic-unit value object.
 *
 * Wraps the AtomicAmount (string of base units, 6 decimals = USDC) into a
 * typed class so business logic never has to do string/bigint arithmetic
 * directly. All math is bigint-exact; no float64.
 *
 * Spec reference: §6 Domain Models Layer.
 */

import {
  type AtomicAmount,
  USDC_SCALE,
  USDC_DECIMALS,
  formatUSDC,
  parseUSDC,
} from '@revalon/types';

export class Money {
  private readonly value: bigint;

  private constructor(atomic: bigint) {
    this.value = atomic;
  }

  // ── Constructors ────────────────────────────────────────────────────
  static fromAtomic(atomic: AtomicAmount | bigint | number): Money {
    if (typeof atomic === 'bigint') return new Money(atomic);
    if (typeof atomic === 'number') return new Money(BigInt(Math.trunc(atomic)));
    if (atomic === '' || atomic === undefined || atomic === null) return new Money(0n);
    try {
      return new Money(BigInt(atomic));
    } catch {
      return new Money(0n);
    }
  }

  /** Parse human input like "12.34" — round-trips with `.format()`. */
  static fromHuman(input: string | number): Money {
    return new Money(BigInt(parseUSDC(String(input))));
  }

  static zero(): Money {
    return new Money(0n);
  }

  // ── Arithmetic ─────────────────────────────────────────────────────
  plus(other: Money): Money {
    return new Money(this.value + other.value);
  }
  minus(other: Money): Money {
    return new Money(this.value - other.value);
  }
  /** multiply by an integer scalar */
  timesInt(n: bigint | number): Money {
    return new Money(this.value * BigInt(n));
  }
  /** multiply by basis points (10000 = 100%) */
  timesBps(bps: number): Money {
    return new Money((this.value * BigInt(Math.round(bps))) / 10_000n);
  }
  /** integer division by another Money — returns ratio as float */
  divToNumber(other: Money): number {
    if (other.value === 0n) return 0;
    // Use 8-decimal precision then convert
    const scaled = (this.value * 100_000_000n) / other.value;
    return Number(scaled) / 100_000_000;
  }
  abs(): Money {
    return new Money(this.value < 0n ? -this.value : this.value);
  }
  negate(): Money {
    return new Money(-this.value);
  }

  // ── Predicates ─────────────────────────────────────────────────────
  isZero(): boolean {
    return this.value === 0n;
  }
  isPositive(): boolean {
    return this.value > 0n;
  }
  isNegative(): boolean {
    return this.value < 0n;
  }
  eq(other: Money): boolean {
    return this.value === other.value;
  }
  lt(other: Money): boolean {
    return this.value < other.value;
  }
  lte(other: Money): boolean {
    return this.value <= other.value;
  }
  gt(other: Money): boolean {
    return this.value > other.value;
  }
  gte(other: Money): boolean {
    return this.value >= other.value;
  }

  // ── Serialization ──────────────────────────────────────────────────
  /** Atomic string — round-trips with `fromAtomic` and matches API JSON. */
  toAtomic(): AtomicAmount {
    return this.value.toString();
  }
  /** Raw bigint — only use for chain calls (writeContract args). */
  toBigInt(): bigint {
    return this.value;
  }
  /**
   * Approximate float — animations only. Never use for arithmetic; precision
   * is lost above 9 quadrillion atomic units.
   */
  toNumber(): number {
    const whole = this.value / USDC_SCALE;
    const frac = this.value % USDC_SCALE;
    return Number(whole) + Number(frac) / Number(USDC_SCALE);
  }
  /** Display-formatted string ("12.34"). */
  format(opts?: { decimals?: number; compact?: boolean; commas?: boolean }): string {
    return formatUSDC(this.value, opts);
  }
  /** Returns `format()` prefixed with $ — useful for hero displays. */
  formatUsd(opts?: { decimals?: number; compact?: boolean }): string {
    const sign = this.value < 0n ? '-' : '';
    return `${sign}$${formatUSDC(this.abs().value, opts)}`;
  }
  /** Returns `format()` with " USDC" suffix. */
  formatUsdc(opts?: { decimals?: number; compact?: boolean }): string {
    return `${this.format(opts)} USDC`;
  }
  toString(): string {
    return this.format({ decimals: USDC_DECIMALS, compact: true, commas: false });
  }
  /** JSON.stringify integration */
  toJSON(): string {
    return this.toAtomic();
  }

  // ── Static helpers ─────────────────────────────────────────────────
  static max(a: Money, b: Money): Money {
    return a.gte(b) ? a : b;
  }
  static min(a: Money, b: Money): Money {
    return a.lte(b) ? a : b;
  }
}
