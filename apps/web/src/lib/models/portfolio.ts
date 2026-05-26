/**
 * PortfolioModel — wraps the borrower's portfolio snapshot.
 *
 * Provides typed accessors for the breakdown panel on /portfolio and the
 * borrow-base computation on /borrow. All atomic strings are wrapped in
 * Money so downstream code can compose arithmetic safely.
 */
import type { FloorBreakdown, PortfolioSnapshot, PositionLeg } from '@revalon/types';

import { Money } from './money';

export class PortfolioModel {
  constructor(public readonly dto: PortfolioSnapshot) {}

  get address(): string {
    return this.dto.address;
  }
  get source(): PortfolioSnapshot['source'] {
    return this.dto.source;
  }
  get legs(): PositionLeg[] {
    return this.dto.legs;
  }
  get observedAt(): Date {
    return new Date(this.dto.observedAtUnix * 1000);
  }
  get breakdown(): BreakdownModel {
    return new BreakdownModel(this.dto.breakdown);
  }
  get policyVersion(): number {
    return this.dto.policyVersion;
  }
  get isEmpty(): boolean {
    return this.legs.length === 0;
  }
  get allowlistedLegs(): PositionLeg[] {
    return this.legs.filter((l) => l.isAllowlisted);
  }
  get unsupportedLegs(): PositionLeg[] {
    return this.legs.filter((l) => !l.isAllowlisted);
  }
}

export class BreakdownModel {
  constructor(public readonly dto: FloorBreakdown) {}

  get floor(): Money {
    return Money.fromAtomic(this.dto.floorAtomic);
  }
  get risk(): Money {
    return Money.fromAtomic(this.dto.riskAtomic);
  }
  get unsupported(): Money {
    return Money.fromAtomic(this.dto.unsupportedAtomic);
  }
  get borrowableNow(): Money {
    return Money.fromAtomic(this.dto.borrowableNowAtomic);
  }
  get totalSupported(): Money {
    return this.floor.plus(this.risk);
  }
  get totalValue(): Money {
    return this.totalSupported.plus(this.unsupported);
  }
  get floorPctOfSupported(): number {
    const sup = this.totalSupported;
    if (sup.isZero()) return 0;
    return this.floor.divToNumber(sup) * 100;
  }
}
