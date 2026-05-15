import type { Loan, LoanCollateralLeg } from '@revalon/types';

/** Sum atomic USDC strings (6 decimals). Returns "0" on empty/invalid. */
export function sumAtomic(values: string[]): string {
  let total = 0n;
  for (const v of values) {
    try {
      total += BigInt(v || '0');
    } catch {
      /* skip */
    }
  }
  return total.toString();
}

export type VaultCollateralTotals = {
  floorAtomic: string;
  riskAtomic: string;
  marketCount: number;
  legCount: number;
};

export function aggregateVaultCollateral(loans: Loan[]): VaultCollateralTotals {
  const legs: LoanCollateralLeg[] = [];
  for (const loan of loans) {
    if (loan.state === 'active' || loan.state === 'liquidation_planned') {
      legs.push(...(loan.collateral ?? []));
    }
  }
  const conditionIds = new Set(legs.map((l) => l.conditionId));
  return {
    floorAtomic: sumAtomic(legs.map((l) => l.floorPairsAtomic)),
    riskAtomic: sumAtomic(legs.map((l) => l.residualAtomic)),
    marketCount: conditionIds.size,
    legCount: legs.length,
  };
}

export type ActiveLoanTotals = {
  principalAtomic: string;
  outstandingAtomic: string;
  feeAtomic: string;
  count: number;
};

export function aggregateActiveLoans(loans: Loan[]): ActiveLoanTotals {
  const active = loans.filter((l) => l.state === 'active' || l.state === 'liquidation_planned');
  return {
    principalAtomic: sumAtomic(active.map((l) => l.principalAtomic)),
    outstandingAtomic: sumAtomic(active.map((l) => l.outstandingDebtAtomic)),
    feeAtomic: sumAtomic(active.map((l) => l.feeAtomic)),
    count: active.length,
  };
}

/** Wallet + vault floor + vault risk (economic position footprint). */
export function totalPositionValueAtomic(
  walletFloor: string,
  walletRisk: string,
  vault: VaultCollateralTotals,
): string {
  return sumAtomic([walletFloor, walletRisk, vault.floorAtomic, vault.riskAtomic]);
}
