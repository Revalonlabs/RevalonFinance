# Shared Packages Workspace

Reusable libraries consumed by the web app, the SDK, and backend-adjacent
tooling:

| Package            | What it exports                                                                       |
| ------------------ | ------------------------------------------------------------------------------------- |
| [`types`](./types) | Canonical TypeScript types — money, loan, liquidation, pool, portfolio, kalshi, admin |
| [`sdk`](./sdk)     | Typed `fetch`-based API client for `/api/v1/*`                                        |
| [`ui`](./ui)       | Reusable React UI primitives (Button, Card, Badge, MoneyDisplay, HealthBar, …)        |

All cross-package imports must use workspace names (`@revalon/*`) — never
relative paths across boundaries.

## Money invariants

- TypeScript: `AtomicAmount = string`. Use `BigInt(atomic)` for math.
- Go (mirror): `pkg/money.Atomic` wraps `*big.Int`.
- Postgres: `NUMERIC(78,0)`.
- Wire format: JSON strings always quoted (e.g. `"85000000"` = 85.000000 USDC).
- Display: `formatUSDC()` from `@revalon/types` is the only sanctioned
  converter for the UI.
