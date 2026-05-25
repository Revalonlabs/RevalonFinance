# `@revalon/types`

Canonical TypeScript types shared by the frontend and the SDK. Mirrors the
JSON shape the Go API returns.

## Rules

- Money values are atomic strings (`AtomicAmount`), never JS `number`.
- Loan / Quote interfaces mirror backend JSON 1:1.
- Keep this package dependency-light and purely type-focused — no runtime
  side effects.

## Modules

| File             | Exports                                                                                                                                             |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `money.ts`       | `AtomicAmount`, `formatUSDC`, `parseUSDC`                                                                                                           |
| `loan.ts`        | `LoanState`, `Loan`, `LoanCollateralLeg`, `QuoteRequest`, `QuoteResponse`, `LTVPerCondition`, `RepayPreview`, `PendingLoanOpen`, `LoanListResponse` |
| `liquidation.ts` | `LiquidationPlan`, `LiquidationStep`, `LiquidationPlanState`, `LiquidationStepState`, `LiquidationStepType`                                         |
| `pool.ts`        | `PoolStats`, `LenderPosition`, `ApyPoint`                                                                                                           |
| `portfolio.ts`   | `PortfolioSnapshot`, `FloorBreakdown`                                                                                                               |
| `kalshi.ts`      | `KalshiPosition`, `KalshiHealthStatus`                                                                                                              |
| `faucet.ts`      | `FaucetStatus`, `FaucetMarket`                                                                                                                      |
| `admin.ts`       | `SystemStatus`, `DriftState`, `ActiveDriftAlert`, `MarketRecord`, `CategoryCap`                                                                     |

## Loan state machine

```ts
type LoanState =
  | 'pending'
  | 'active'
  | 'overdue' // markOverdue, post-maturity
  | 'liquidation_planned' // legacy alias
  | 'liquidation_pending' // triggerLiquidation, grace expired
  | 'closed_repaid'
  | 'closed_liquidated'
  | 'closed_bad_debt';
```

The `Loan` interface carries the grace-period + liquidation-outcome fields
(`gracePeriodEndsAt`, `gracePeriodSeconds`, `badDebt`,
`recoveredUsdcAtomic`, `opsFeeAtomic`, `surplusReturnedAtomic`,
`lenderHaircutAtomic`, `reserveDrawnAtomic`) so the loan detail page can
render the full liquidation outcome without a second request.

## `RepayPreview`

The shape returned by `GET /api/v1/loans/:loanId/repay-preview`. The
frontend `useRepayLoan` hook keys its entire state machine off these
fields:

```ts
interface RepayPreview {
  loanId: string;
  loanState: LoanState;
  outstandingDebtAtomic: AtomicAmount;
  opsFeeAtomic: AtomicAmount;
  totalRepayAtomic: AtomicAmount;
  borrowerBalanceAtomic: AtomicAmount;
  borrowerAllowanceAtomic: AtomicAmount;
  requiredAllowanceAtomic: AtomicAmount;
  needsApproval: boolean;
  hasSufficientBalance: boolean;
  settlementAsset: string;
  vaultAddress: string;
  loanManagerAddress: string;
  repayable: boolean;
  blockedReason?: string;
  inGracePeriod: boolean;
  gracePeriodEndsAt?: number;
  secondsToGraceEnd?: number;
  maturityTs: number;
  nowUnix: number;
}
```
