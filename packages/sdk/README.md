# `@revalon/sdk`

Typed fetch client for `/api/v1/*`. Used by every web hook in
`apps/web/src/hooks/*`. Pure ESM, type-only deps on `@revalon/types`.

## Highlights

- Centralised HTTP request handling and typed `RevalonError` envelopes.
- Optional bearer-token injection via `getAccessToken` so the same client
  works for both anonymous calls (`/pool/stats`) and authenticated calls
  (`/loans/:id`).
- Stable surface — adding endpoints is additive, never breaking.

## Modules

| File           | Functions                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `client.ts`    | `createClient`, `RevalonClient`, `RevalonError`                                                                                |
| `portfolio.ts` | `getPortfolio`, `refreshPortfolio`                                                                                             |
| `quotes.ts`    | `createQuote`, `getQuote`                                                                                                      |
| `loans.ts`     | `listLoans`, `getLoan`, `recordOpenSubmission`, `getRepayPreview`, `recordRepaySubmission`, `getLoanDrift`                     |
| `pool.ts`      | `getPoolStats`, `getApyHistory`, `getLenderPosition`, `recordDepositSubmission`, `recordWithdrawSubmission`                    |
| `kalshi.ts`    | `setKalshiApiKey`, `getKalshiPositions`, `submitKalshiSnapshot`                                                                |
| `admin.ts`     | `getSystemStatus`, `getMarkets`, `addMarket`, `getAuditEvents`, `getActiveDriftAlerts`, `getCategoryCaps`, `runShadowAnalysis` |
| `profile.ts`   | `getUserProfile`, `updateUserProfile`                                                                                          |
| `faucet.ts`    | `getFaucetStatus`, `getFaucetMarkets`, `claimFaucet`                                                                           |

## Development

```bash
pnpm --filter @revalon/sdk typecheck
```

## Repay / liquidation surface

```ts
import { getRepayPreview, recordRepaySubmission } from '@revalon/sdk';

const preview = await getRepayPreview(client, loanId);
if (preview.needsApproval) {
  /* call ERC20.approve */
}
if (preview.repayable) {
  /* call LoanManager.repayFullAndClose */
}
await recordRepaySubmission(client, loanId, { txHash });
```

The full `RepayPreview` shape (incl. grace-window timing and blocked-reason
hints) is owned by `@revalon/types`.
