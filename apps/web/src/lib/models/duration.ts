/**
 * Duration — human-friendly time-window helper.
 *
 * Used by LoanModel.gracePeriodRemaining and the countdown timer. Pure
 * value object — no React/DOM dependencies so unit tests run instantly.
 */
export class Duration {
  private constructor(public readonly ms: number) {}

  static fromMs(ms: number): Duration {
    return new Duration(Math.max(0, Math.floor(ms)));
  }
  static fromSeconds(s: number): Duration {
    return Duration.fromMs(s * 1000);
  }
  static between(from: number, to: number): Duration {
    return Duration.fromMs(to - from);
  }

  get seconds(): number {
    return Math.floor(this.ms / 1000);
  }
  get minutes(): number {
    return Math.floor(this.ms / (60 * 1000));
  }
  get hours(): number {
    return Math.floor(this.ms / (60 * 60 * 1000));
  }
  get days(): number {
    return Math.floor(this.ms / (24 * 60 * 60 * 1000));
  }

  isZero(): boolean {
    return this.ms === 0;
  }
  isPositive(): boolean {
    return this.ms > 0;
  }

  /**
   * Friendly format: "3d 4h", "12h 8m", "47m", "23s".
   * Used for grace-period countdowns and "X ago" labels.
   */
  format(opts: { precision?: 'second' | 'minute' } = {}): string {
    const { precision = 'second' } = opts;
    const totalSec = this.seconds;
    if (totalSec <= 0) return '0s';
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;

    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) {
      return precision === 'minute' ? `${minutes}m` : `${minutes}m ${seconds}s`;
    }
    return `${seconds}s`;
  }
}
