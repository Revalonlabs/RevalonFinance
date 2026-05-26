/**
 * LoanModel — domain entity wrapping the on-the-wire `Loan` DTO.
 *
 * Used by hooks (via `select`) so consumers never reach for raw string
 * comparisons against `loan.state` in JSX. All UI conditionals route through
 * named getters — `loan.isAtRisk`, `loan.isRepayable`, etc. — which keeps
 * business logic out of components and surfaces gaps via TypeScript.
 *
 * Spec reference: §6 Domain Models Layer.
 */
import type { Loan, LoanState } from '@revalon/types';

import { Duration } from './duration';
import { Money } from './money';

export type HealthStatus = 'safe' | 'warning' | 'danger' | 'closed';

export class LoanModel {
  constructor(public readonly dto: Loan) {}

  // ── Identity ──────────────────────────────────────────────────────
  get id(): string {
    return this.dto.loanId;
  }
  get borrower(): string {
    return this.dto.borrowerAddress;
  }

  // ── Financial amounts ─────────────────────────────────────────────
  get principal(): Money {
    return Money.fromAtomic(this.dto.principalAtomic);
  }
  get originationFee(): Money {
    return Money.fromAtomic(this.dto.feeAtomic);
  }
  get outstandingDebt(): Money {
    return Money.fromAtomic(this.dto.outstandingDebtAtomic);
  }
  get debtAtMaturity(): Money {
    return Money.fromAtomic(this.dto.debtAtMaturityAtomic);
  }

  // ── State ─────────────────────────────────────────────────────────
  get state(): LoanState {
    return this.dto.state;
  }
  get isPending(): boolean {
    return this.state === 'pending';
  }
  get isActive(): boolean {
    return this.state === 'active';
  }
  get isOverdue(): boolean {
    return this.state === 'overdue';
  }
  get isLiquidating(): boolean {
    return this.state === 'liquidation_pending' || this.state === 'liquidation_planned';
  }
  get isClosed(): boolean {
    return this.state.startsWith('closed_');
  }
  get isRepaid(): boolean {
    return this.state === 'closed_repaid';
  }
  get isLiquidated(): boolean {
    return this.state === 'closed_liquidated';
  }
  get isBadDebt(): boolean {
    return this.state === 'closed_bad_debt';
  }
  /** Eligible to call repayFullAndClose. */
  get isRepayable(): boolean {
    return this.isActive || this.isOverdue;
  }

  // ── Health ────────────────────────────────────────────────────────
  get healthFactor(): number {
    const n = parseFloat(this.dto.healthFactor ?? '0');
    return Number.isFinite(n) ? n : 0;
  }
  get isAtRisk(): boolean {
    return this.healthFactor < 1.1 && this.healthFactor > 0 && !this.isClosed;
  }
  get isLiquidatable(): boolean {
    return this.healthFactor < 1.0 && this.healthFactor > 0 && !this.isClosed;
  }
  get healthStatus(): HealthStatus {
    if (this.isClosed) return 'closed';
    const hf = this.healthFactor;
    if (hf >= 1.3) return 'safe';
    if (hf >= 1.1) return 'warning';
    return 'danger';
  }

  // ── Time ─────────────────────────────────────────────────────────
  get openedDate(): Date {
    return new Date(this.dto.openedAt * 1000);
  }
  get maturityDate(): Date {
    return new Date(this.dto.maturityTs * 1000);
  }
  get isMatured(): boolean {
    return Date.now() > this.maturityDate.getTime();
  }
  get closedDate(): Date | null {
    return this.dto.closedAt ? new Date(this.dto.closedAt * 1000) : null;
  }
  get gracePeriodEnd(): Date | null {
    if (!this.dto.gracePeriodEndsAt) return null;
    return new Date(this.dto.gracePeriodEndsAt * 1000);
  }
  get gracePeriodRemaining(): Duration | null {
    if (!this.gracePeriodEnd) return null;
    return Duration.between(Date.now(), this.gracePeriodEnd.getTime());
  }
  get timeToMaturity(): Duration {
    return Duration.between(Date.now(), this.maturityDate.getTime());
  }

  // ── Business logic ────────────────────────────────────────────────
  /**
   * Pre-flight check for the Repay CTA. Returns `{ok:false, reason}` to make
   * the disabled-button tooltip a one-liner. Reasons mirror what the API's
   * RepayPreview.blockedReason returns so the wording is consistent.
   */
  canRepay(walletBalance: Money): { ok: boolean; reason?: string } {
    if (!this.isRepayable) {
      return { ok: false, reason: `Loan is ${this.statusLabel} — cannot repay.` };
    }
    if (this.outstandingDebt.isZero()) {
      return { ok: false, reason: 'No debt outstanding.' };
    }
    if (walletBalance.lt(this.outstandingDebt)) {
      return {
        ok: false,
        reason: `Need ${this.outstandingDebt.formatUsdc()} — you have ${walletBalance.formatUsdc()}.`,
      };
    }
    return { ok: true };
  }

  // ── Display helpers ───────────────────────────────────────────────
  get statusLabel(): string {
    const labels: Record<LoanState, string> = {
      pending: 'Pending',
      active: 'Active',
      overdue: 'Overdue',
      liquidation_planned: 'Liquidating',
      liquidation_pending: 'Liquidating',
      closed_repaid: 'Repaid',
      closed_liquidated: 'Liquidated',
      closed_bad_debt: 'Bad debt',
    };
    return labels[this.state] ?? this.state;
  }

  /** Convenience — get the raw DTO out (for hooks that still need it). */
  toDto(): Loan {
    return this.dto;
  }
}
