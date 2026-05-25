# API Service

Go backend for Revalon (`github.com/revalon/api`). Requires Go 1.23+.

## Binaries

| Binary | Path | Purpose |
| --- | --- | --- |
| `api` | `cmd/api/main.go` | Gin HTTP server, runs migrations on boot, hosts `/api/v1/*` |
| `reconciler` | `cmd/reconciler/main.go` | Standalone chain-event indexer (also embedded in `api`) |
| `keeper` | `cmd/keeper/main.go` | Periodic on-chain actions (`markOverdue`, `triggerLiquidation`) |

```bash
go run ./cmd/api
go run ./cmd/reconciler
go run ./cmd/keeper   # requires KEEPER_PRIVATE_KEY
```

## Core modules

| Package | Responsibility |
| --- | --- |
| `internal/httpapi` | Route registration, request handling, error envelopes |
| `internal/middleware` | Privy JWT verification + per-route rate limiting |
| `internal/contracts` | Typed chain client (ABIs, `Dial`, `CallView`, `ERC20BalanceOf`, `CTFPayoutDenominator`, …) |
| `internal/quotes` | EIP-712 quote signing (raw key in dev, AWS KMS in prod) |
| `internal/portfolio` | Polymarket portfolio decomposition into floor / risk / unsupported |
| `internal/underwriting` | Dynamic-LTV engine, per-condition caps, drift-aware haircuts |
| `internal/drift` | Resolution-probability drift monitor + alert ledger |
| `internal/marketsync` | Predexy feed ingestion into `market_features_cache` |
| `internal/loans` | Loan store: state machine, grace-period columns, liquidation outcomes, `BuildRepayPreview` |
| `internal/lendingpool` | Lender deposits / yield / `BadDebtAbsorbed` accounting |
| `internal/liquidation` | Off-chain plan drafts + reconciler-driven event recorders (plan / step / finalize / bad debt) |
| `internal/keeperjobs` | `MaturityChecker` (active → overdue → liquidation_pending). Tx sending via a small `TxSender` interface for testability |
| `internal/reconciler` | Pulls chain logs, dispatches them to `loans`, `liquidation`, `lendingpool` |
| `internal/kalshi` | Kalshi API key vault + position sync |
| `internal/faucet` | Testnet pUSD / USDC / POL drip + audit ledger |

## Data + migrations

SQL migrations live in `migrations/` and are applied automatically on API
start (`schema_migrations` table). All money columns are `NUMERIC(78,0)`.

| File | What it adds |
| --- | --- |
| `001_init.sql` | `loans`, `quotes`, `portfolio_snapshots`, `liquidation_plans/steps`, `audit_events`, `system_config`, … |
| `002_dynamic_ltv.sql` | Dynamic-LTV cache + drift monitor + category caps |
| `003_faucet.sql` | `faucet_claims`, rate-limit cache |
| `004_seed_testnet_markets.sql` | Pre-allowlisted Polymarket markets |
| `005_user_profiles.sql` | Privy user profile cache |
| `006_loan_fee_ledger.sql` | Deferred origination fee accrual & treasury settlement |
| `007_liquidation_keeper.sql` | `loans.state` += `overdue` / `liquidation_pending` / `closed_bad_debt`; `grace_period_ends_at_unix`, `bad_debt`, recovery columns; `keeper_jobs`, `bad_debt_ledger`, `uma_requests`; fee tunables in `system_config` |

## Auth model

- JWT verification via Privy JWKS in `internal/middleware/auth.go`.
- Protected routes require `Authorization: Bearer <token>`.
- The handler can read the verified address via `middleware.AddressFromCtx(ctx)`.

## Environment variables (highlights)

```bash
# Chain
CHAIN_ID=80002
RPC_URL_PRIMARY=...
RPC_URL_FALLBACK=...
RECONCILER_MAX_BLOCKS_PER_POLL=10
RECONCILER_START_BLOCK=          # optional explicit start
RECONCILER_LOOKBACK_BLOCKS=200000

# Contracts (filled by `pnpm contracts:deploy:amoy`)
CTF_CONTRACT_ADDRESS=
SETTLEMENT_ASSET_ADDRESS=
VAULT_CONTRACT_ADDRESS=
POLICY_REGISTRY_ADDRESS=
LOAN_MANAGER_ADDRESS=
LIQUIDATION_EXECUTOR_ADDRESS=
LENDING_POOL_ADDRESS=

# Signer (dev only — production uses KMS_KEY_ID)
POLICY_SIGNER_ADDRESS=
POLICY_SIGNER_PRIVATE_KEY=

# Keeper (cmd/keeper)
KEEPER_PRIVATE_KEY=              # hot wallet for markOverdue / triggerLiquidation
PROTOCOL_TREASURY_ADDRESS=       # fee sink for ops flat + residual %

# DB / cache
DATABASE_URL=postgres://...
REDIS_URL=redis://localhost:6379

# Auth
PRIVY_APP_ID=
PRIVY_JWKS_URL=
```

## Local run

```bash
go run ./cmd/api
go test ./... -count=1
```

## Pre-push checks

```bash
gofmt -w .
go vet ./...
go test ./... -count=1
```

## Testing infrastructure

The Go test suite uses an **embedded Postgres** (`github.com/fergusstrange/embedded-postgres`)
spun up per process via `internal/testdb`. Schema is migrated once and tables
are `TRUNCATE`d between tests for sub-50 ms isolation. Every test package that
talks to the DB ships a `TestMain` that calls `testdb.Shutdown()` so the
embedded cluster (and its shared-memory segment) is released cleanly on
process exit — this is what prevents the `initdb: FATAL: could not create
shared memory segment` flake on macOS when running `go test ./...`
repeatedly.

The `MaturityChecker` keeper depends on a tiny `TxSender` interface, so its
test suite uses a `fakeSender` to assert it dispatches the right ABI method
without a real chain.

### Coverage of the repay / liquidation pipeline

| Package | Coverage |
| --- | --- |
| `internal/loans` | 94.5 % |
| `internal/contracts` | 94.1 % |
| `internal/keeperjobs` | 91.7 % |
| `internal/liquidation` | 90.3 % |
| `internal/reconciler` | 67.7 % (new event handlers 83–100 %) |

End-to-end tests in `internal/reconciler/e2e_test.go` stitch reconciler +
keeper + store + lending pool together for the full repay, grace-window,
liquidation, and bad-debt scenarios.
