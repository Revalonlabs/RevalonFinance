# Web App (`@revalon/web`)

Next.js 16 App Router frontend for Revalon. React 19, Tailwind, Privy v3,
Wagmi v2 + viem, TanStack Query v5.

## Responsibilities

- Wallet / auth UX via Privy + Wagmi (email, injected wallet, Google).
- Fetching API data through `@revalon/sdk`.
- Rendering portfolio decomposition, dynamic LTV breakdown, drift monitor,
  earn dashboard, faucet onboarding.
- Owning the **repay & liquidation UX** for the entire loan state machine.

## Repay / liquidation UI

| Component                 | File                                | Role                                                                                                                                                                                                                                                         |
| ------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `RepayLoanModal`          | `src/components/RepayLoanModal.tsx` | Approval + repay flow. Reads `RepayPreview` to show fee breakdown, balance, allowance and an `Approve → Repay → Confirm` stepper                                                                                                                             |
| `useRepayLoan`            | `src/hooks/useLoans.ts`             | TanStack-Query state machine: re-fetches the preview, dispatches `ERC20.approve(loanManager, debt)` if `needsApproval`, then `LoanManager.repayFullAndClose(loanId)`, then posts the tx hash to `/repay-submission` so the reconciler matches it immediately |
| `GraceCountdownBanner`    | `src/app/loans/[loanId]/page.tsx`   | Live countdown for loans inside `gracePeriodEndsAt`; switches to a "grace expired" warning once liquidation is imminent                                                                                                                                      |
| `LiquidationOutcomePanel` | same file                           | Renders `recoveredUsdcAtomic`, `opsFeeAtomic`, `surplusReturnedAtomic`, `reserveDrawnAtomic`, `lenderHaircutAtomic` for `closed_liquidated` and `closed_bad_debt` loans                                                                                      |
| `StateBadge`              | same file                           | Color-coded badge that distinguishes `active` / `overdue` / `liquidation_pending` / `closed_repaid` / `closed_liquidated` / `closed_bad_debt`                                                                                                                |

The flow obeys two protocol invariants:

1. Money values are `AtomicAmount` (string) all the way through — never JS
   `number`. Render via `formatUSDC(atomic)` from `@revalon/types`.
2. The browser never talks to Alchemy directly. RPC reads (`balanceOf`,
   `allowance`, `outstandingDebt`) go through the Go API. Only the
   user-initiated `approve` and `repayFullAndClose` writes touch the chain
   via wagmi.

## Run

```bash
pnpm --filter @revalon/web dev
pnpm --filter @revalon/web build
pnpm --filter @revalon/web start
```

## Pre-push checks

```bash
pnpm --filter @revalon/web lint
pnpm --filter @revalon/web typecheck
pnpm --filter @revalon/web build
pnpm --filter @revalon/web test                         # Vitest unit
pnpm --filter @revalon/web exec playwright test         # Playwright E2E
```

## Auth & API behaviour

- The SDK client is initialised in `src/app/providers.tsx`.
- Protected hooks (`useLoans`, `useRepayLoan`, `useLenderPosition`, …) only
  run when `usePrivy().authenticated` is `true`. This avoids 401 floods
  during sign-in.
- API base URL is empty in the browser; `/api/v1/*` is rewritten in
  `next.config.mjs` to either `API_INTERNAL_URL` (server-side in Docker) or
  `NEXT_PUBLIC_API_URL` (host dev).

## Styling guidance

- Global theme lives in `src/app/globals.css` — vivid lavender on near-black.
- Reusable shell / navigation in `src/components/Shell.tsx`.
- Interactive controls: `@/components/ui` (shadcn-style `Button`, `Input`,
  `Toggle`, `Card`, `Badge`) plus `lucide-react` icons — avoid legacy
  `btn-primary` / raw `<button>` for new UI.
- Layout utilities: `card`, `pill-*` in `globals.css` for tables and
  badges.

## Routes

```
/                  overview, public
/portfolio         /(authed) Polymarket portfolio + floor / risk breakdown
/borrow            quote + signed borrow flow
/loans             list + filter borrower's loans
/loans/:loanId     detail view, repay modal, grace banner, liquidation panel
/earn              lender dashboard
/earn/positions    individual lender position
/kalshi            Kalshi onboarding + position view
/faucet            testnet onboarding (pUSD + USDC + POL + CTF mint)
/admin             system-status, markets, drift alerts, categories
```
