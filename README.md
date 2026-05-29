# Revalon Finance

> Floor-aware lending for Polymarket and Kalshi prediction-market traders, on Polygon PoS.

Revalon lets traders borrow USDC against their YES/NO positions without selling. We
classify the portfolio into a **floor** (mergeable pairs — guaranteed redeemable for
USDC) and a **risk** leg (residual side, marked to last price), then advance up to
`floor × LTVfloor + risk × LTVrisk` against signed off-chain quotes.

```
revalon/
├─ apps/
│  ├─ web/            Next.js 16 App Router frontend (Privy + Wagmi + TanStack Query)
│  └─ contracts/      Hardhat + Foundry smart contracts (Solidity 0.8.27)
├─ packages/
│  ├─ types/          @revalon/types — shared TypeScript types (AtomicAmount, Loan, Quote, …)
│  ├─ sdk/            @revalon/sdk   — typed fetch client for /api/v1/*
│  └─ ui/             @revalon/ui    — shared React components & theme
├─ services/
│  └─ api/            Go 1.23 backend (Gin, pgx, go-ethereum, asynq, KMS-ready signer)
└─ docker-compose.yml
```

---

## Stack at a glance

| Layer      | Technology                                                                        |
| ---------- | --------------------------------------------------------------------------------- |
| Chain      | Polygon Amoy (testnet, chainId `80002`) → Polygon mainnet                         |
| Contracts  | Solidity `0.8.27` w/ Cancun + viaIR. OpenZeppelin 5.x, Hardhat + Foundry          |
| Backend    | Go 1.23, Gin, pgx, go-ethereum, AWS KMS signer, asynq + go-redis, zap             |
| Database   | PostgreSQL (Neon) — hand-written SQL migrations, `NUMERIC(78,0)` for atomic units |
| Frontend   | Next.js 16.x, React 19, Tailwind, Privy v3, Wagmi v2 + viem, TanStack Query v5    |
| Settlement | `pUSD` (testnet `MockPUSD`) → real Polymarket pUSD on mainnet                     |
| Auth       | Privy.io (email + wallet + Google), JWT verified server-side via JWKS             |

---

## Getting started

### 1. Install once

```bash
node --version       # ≥ 22
pnpm --version       # ≥ 10
go version           # ≥ 1.23
docker --version     # any recent
```

### 2. Configure secrets

```bash
cp .env.example .env
# Fill in: RPC_URL_PRIMARY, DEPLOYER_PRIVATE_KEY, PRIVY_*, DATABASE_URL.
```

### 3. Database schema (Neon, or any Postgres)

The Go API applies every `services/api/migrations/*.sql` file in order on startup
(schema table: `schema_migrations`). Migrations are additive — re-running on an
existing DB is safe.

| File                           | Purpose                                                                                                                                                               |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `001_init.sql`                 | Core protocol tables (`loans`, `quotes`, `portfolio_snapshots`, `liquidation_plans`, `audit_events`, …)                                                               |
| `002_dynamic_ltv.sql`          | Dynamic-LTV cache, drift monitor, category caps                                                                                                                       |
| `003_faucet.sql`               | Testnet faucet claim ledger (in-house POL / pUSD / USDC drip)                                                                                                         |
| `004_seed_testnet_markets.sql` | Pre-allowlisted Polymarket markets for the testnet faucet                                                                                                             |
| `005_user_profiles.sql`        | Privy user profile cache (display name, wallet metadata)                                                                                                              |
| `006_loan_fee_ledger.sql`      | Deferred-origination-fee accrual + treasury settlement ledger                                                                                                         |
| `007_liquidation_keeper.sql`   | Grace-period state machine (`overdue` / `liquidation_pending` / `closed_bad_debt`), `keeper_jobs`, `bad_debt_ledger`, `uma_requests`, fee tunables in `system_config` |

Optional manual run (matches what the API does):

```bash
psql "$DATABASE_URL" -f services/api/migrations/001_init.sql
# …apply 002–007 in order
```

### 4. Install JS workspaces

```bash
pnpm install
```

### 5. Run everything

Two single-command workflows are wired up at the repo root, optimised for two
different environments:

#### Option A (recommended on macOS) — `pnpm dev`

```bash
pnpm dev
```

Runs the API + Redis in Docker **and** Next.js on the host in a single terminal,
multiplexed via `concurrently`. Logs are prefixed with `[docker]` and `[web]`.
Ctrl-C tears both down.

Why this is the default on macOS: Docker Desktop's VM is typically capped at
~4 GiB, but Next 16 + React 19 + wagmi/privy dev-compile spikes past 3 GiB on
first warm-up. Running the web app in Docker on a 4 GiB VM silently OOMs the
container after a few minutes (symptom: browser shows `ERR_CONNECTION_REFUSED`).
Running Next on the host avoids the cap entirely and gives you Turbopack +
native HMR with no mount overhead.

Mapping behind `pnpm dev`:

| Script          | What it runs                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| `pnpm dev`      | `docker compose up` (api + redis) + `pnpm --filter @revalon/web dev` — host Next, recommended on macOS    |
| `pnpm dev:full` | Linux full-stack: api + redis + web all in Docker with `REVALON_USE_POLLING=false` for native-inotify HMR |
| `pnpm dev:web`  | host Next dev only (Turbopack)                                                                            |
| `pnpm dev:api`  | api + redis containers only                                                                               |
| `pnpm dev:stop` | tear down all compose containers (incl. `web` profile)                                                    |

#### Option B (Linux / beefy Mac) — `pnpm dev:full`

```bash
pnpm dev:full         # = docker compose --profile web up -d (everything in Docker)
```

Brings up Redis + API + Web all in containers via the gated `web` profile, and
disables file-watcher polling because Linux propagates `inotify` natively
through bind mounts — HMR works the same as on host with zero CPU tax.

**Recommended environment**: Ubuntu 24.04 + Docker Engine on a machine with
≥ 16 GB RAM (idles ~1.5-2.5 GB resident with the whole stack). See
[`docs/LINUX_QUICKSTART.md`](./docs/LINUX_QUICKSTART.md) for a step-by-step
toolchain install for an Ubuntu Zenbook / workstation.

On macOS, `pnpm dev:full` requires ≥ 6 GiB allocated to Docker Desktop
(Settings → Resources → Memory). On a 4 GiB VM the web container will
OOM-loop after a few minutes — stay on `pnpm dev` instead.

#### What gets exposed

| Service | Port | URL                           | Lives where in option A |
| ------- | ---- | ----------------------------- | ----------------------- |
| Web     | 3000 | http://localhost:3000         | host (Next dev)         |
| API     | 8080 | http://localhost:8080/healthz | docker container        |
| Redis   | 6379 | (internal)                    | docker container        |

The Next config rewrites `/api/v1/*` to `API_INTERNAL_URL` (when set, used in
Docker) or `NEXT_PUBLIC_API_URL` (used on host). Browsers always hit
`http://localhost:3000` and proxy to the Go API transparently.

#### Chain RPC is server-side only

The browser never calls a third-party node. **All** chain traffic — wagmi reads
(`eth_call`, balances, receipts, logs) **and** the Privy embedded wallet's
gas/nonce/broadcast — is sent to the same-origin proxy `POST /api/v1/rpc`, which
the Go API forwards to `RPC_URL_PRIMARY` → `RPC_URL_FALLBACK` server-side. This
keeps the Alchemy key off the client and stops the node being abused from the UI.

- Frontend wiring: `apps/web/src/lib/chains.ts` points every chain's `rpcUrls`
  (including Privy's `privyWalletOverride`) at `${origin}/api/v1/rpc`.
- Backend proxy: `services/api/internal/rpcproxy` — JSON-RPC method allowlist
  (reads + `eth_sendRawTransaction`; account/admin/debug methods rejected),
  per-IP rate limit (`LimitRPC`, 600/min), and primary→fallback failover.
- There is intentionally **no** `NEXT_PUBLIC_RPC_URL_*`. Setting one would
  re-expose the node to the client — leave it unset in every environment
  (including the DigitalOcean web component).
- CSP `connect-src` for RPC is just `'self'`; no node origins are whitelisted.

#### Caveats — running everything in Docker on an 8 GiB Mac

Docker Desktop's VM size is configured globally and competes with macOS itself

- everything else you have open. On an **8 GiB machine**:

* Docker default (~4 GiB VM): not enough for `pnpm dev:docker`. Web container
  OOMs after a few minutes (the symptom you might've already hit).
* Docker at 6 GiB: web container fits, but macOS is left with ~2 GiB for the OS,
  Cursor, browser tabs, Slack, etc. You'll see swap thrash, fan spin-up, and
  occasional UI lag. Acceptable for a focused 30-min demo; painful for an
  8-hour coding day.
* Docker at 7 GiB: do not. macOS itself needs at least ~1.5 GiB free for the
  window manager + WindowServer + the Spotlight indexer. Going higher than 6
  GiB on an 8 GiB box trades dev container stability for laptop usability.
* The compose file already lifts the per-container `mem_limit` to 6 GiB and
  bumps `--max-old-space-size=5120` for the web service, so once the VM has
  the headroom, the container itself won't artificially throttle.

Net recommendation on this box: **stay on `pnpm dev`** for daily development.
Reach for `pnpm dev:docker` only when you need to reproduce a containerised
build (CI smoke, Linux parity check). You can temporarily raise Docker memory
to 6 GiB before each run and drop it back to 4 GiB afterwards.

PostgreSQL is **not** containerised because the project ships against a
managed Neon DB. Replace `DATABASE_URL` to switch.

If Redis fails to pull or start with **No such image** (stale cache or registry
glitch), see **Troubleshooting Redis / Docker Compose** below — the stack builds
a local **`revalon/redis:dev`** image first.

---

## Manual QA (local smoke test)

Use this checklist before demos or releases. Assumes `.env` is filled (`DATABASE_URL`,
`NEXT_PUBLIC_PRIVY_APP_ID`, contract addresses, `RPC_URL_PRIMARY`, Redis URL for
bare-metal runs, optional `PREDEXY_BASE_URL`).

### 1. Docker stack

```bash
docker compose build redis
docker compose up --build
```

Wait until `revalon_api` logs `http listening` and `migrations ok`. In another
terminal:

```bash
curl -sS http://localhost:8080/healthz
curl -sS http://localhost:3000/api/v1/pool/stats | head -c 200
```

Expect `healthz` **200** and pool stats **JSON** (not `ECONNREFUSED`). The web
app rewrites `/api/v1/*` to the API; inside Docker the server uses
`API_INTERNAL_URL=http://api:8080`.

### 2. Database

After the API has started once, confirm migrations and Predexy cache (if sync ran):

```bash
psql "$DATABASE_URL" -c "SELECT filename FROM schema_migrations ORDER BY 1;"
psql "$DATABASE_URL" -c "SELECT COUNT(*) FROM market_features_cache;"
```

You should see `001_init.sql`, `002_dynamic_ltv.sql`, and a non‑negative row count
in `market_features_cache` once Predexy sync has run.

### 3. UI (browser)

Open **http://localhost:3000**. Exercise:

- **Overview** — protocol cards load (`/api/v1/pool/stats`, system widgets).
- **Faucet** _(testnet only)_ — sign in, claim 1,000 pUSD + 1,000 USDC + 0.5 POL gas, then mint mock Polymarket positions per market. Drives the testnet user-onboarding funnel.
- **Portfolio** — enter an address or connect wallet; data loads via
  `/api/v1/portfolio/:address`.
- **Borrow** — after auth, quote flow shows dynamic LTV (borrow base, per‑condition breakdown).
- **Loans / Earn / Kalshi** — pages render; authenticated calls return 401 without Privy JWT (expected).
- **Admin** — with Privy login, drift alerts + category caps load
  (`/api/v1/admin/drift/active`, `/api/v1/admin/categories`).

### 4. Automated checks (from repo root)

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm turbo typecheck --force
pnpm --filter @revalon/web build
cd services/api && gofmt -w . && go vet ./... && go test ./... -count=1
```

This is the same quality bar enforced by CI and should pass locally before push.

### 5. API contract reference

- OpenAPI spec: `openapi.yaml`
- Route wiring source of truth: `services/api/internal/httpapi/router.go`

### 6. CI/CD guardrails

GitHub Actions workflows:

- `.github/workflows/ci.yml` — critical quality gates on push/PR:
  - pnpm install + workspace typecheck
  - lint
  - web production build
  - contracts compile + tests
  - API gofmt/vet/tests
  - Docker compose image build smoke
- `.github/workflows/cd.yml` — image build/publish + optional DigitalOcean SSH deploy.

### 7. Auth troubleshooting (`unauthorized`)

Protected endpoints (`/api/v1/loans*`, `/api/v1/admin*`, several `/pool` and `/kalshi`
routes) **must** receive a Privy bearer token. A 401 here is usually expected when:

- user is not signed in yet, or
- frontend fired protected queries before auth state was ready.

This repo now guards protected hooks behind `usePrivy().authenticated`, and the API
client singleton updates token provider dynamically so auth headers are attached once
login completes.

If you still see 401s:

1. Confirm browser request has `Authorization: Bearer ...` header.
2. Confirm token audience matches `PRIVY_APP_ID`.
3. Confirm backend JWKS URL resolves and server clock is sane.

#### `forbidden` on `/api/v1/admin/*` (403)

Admin routes are gated by `middleware.AdminAllowlist`. It accepts **any wallet
linked to your Privy user** that is on `ADMIN_WALLET_ADDRESSES` — embedded or
external (MetaMask, Backpack, …). It checks the JWT claim first, then falls back
to the authoritative Privy user API (`PrivyDirectory`, needs `PRIVY_APP_SECRET`)
to resolve every linked wallet.

If you still get 403:

- Ensure the admin wallet is **linked to your Privy account** (log in with it
  once, or use _Link wallet_). A wallet only connected in MetaMask but never
  linked to Privy isn't attributed to your user, **or**
- add your actual wallet to both `ADMIN_WALLET_ADDRESSES` (API) and
  `NEXT_PUBLIC_ADMIN_WALLET_ADDRESSES` (web route guard), **or**
- confirm `PRIVY_APP_SECRET` is set so the authoritative fallback can run.

Outside production the 403 body names the authenticated vs. expected wallets so
the mismatch is obvious. Full operator guide: [`docs/ADMIN_OPERATIONS.md`](docs/ADMIN_OPERATIONS.md).

### Troubleshooting Redis / Docker Compose

**`No such image: redis:7.x-alpine`**  
Compose used to pull the library image by tag alone. We now **`docker compose build redis`**
first: a wrapper at `docker/redis/Dockerfile` extends `FROM redis:7-alpine` and tags
**`revalon/redis:dev`**, which avoids flaky tag resolution on some engines.

Also avoid hard-coded **`container_name`** on Redis/API/Web so project-scoped names
don't collide across stacks.

**Phantom errors** (`No such container` right after Creating, or `Image … Pulled` then `No such image`):  
These come from corrupted Docker Desktop / Compose state, not from this repo. Try in order:

1. `docker compose down -v`
2. Quit Docker Desktop fully, start it again
3. **Reset / factory reset** Docker Desktop only if you're comfortable losing local images/containers

---

## Deployment strategy (DigitalOcean)

### Recommended: Docker Compose on a single Droplet (v1)

Use one repo + Compose deployment first:

- faster setup and simpler rollback,
- easier parity with local dev,
- one place to manage env vars and service networking.

Good fit while traffic is moderate and team size is small.

### When to split into separate containers/services

Move to split services when you need:

- independent scaling for web vs API,
- strict blast-radius isolation,
- blue/green or canary deploys per service,
- separate ownership/security boundaries.

Practical progression:

1. Start with Compose on Droplet.
2. Move images to GHCR (already in CD workflow).
3. Shift API/web to managed container platform (or Kubernetes) once ops needs justify it.

---

## Operator notes for LLM-assisted debugging

For fast context gathering:

1. Read `README.md`, then directory READMEs (`apps/*`, `services/api`, `packages/*`).
2. Use `openapi.yaml` for endpoint intent and auth expectations.
3. Check `services/api/internal/httpapi/router.go` for real route middleware.
4. Verify money type boundaries (`AtomicAmount` in TS, integer/decimal in Go).
5. Run smoke commands before deep debugging:
   - `pnpm turbo typecheck --force`
   - `pnpm --filter @revalon/web build`
   - `cd services/api && go test ./... -count=1`
   - `curl http://localhost:8080/healthz`
   - `curl http://localhost:3000/api/v1/pool/stats`

---

## Deploying contracts (Polygon Amoy)

The deploy script is **idempotent** — re-running it after a partial
deployment resumes from the `apps/contracts/deployments/<network>.json`
artifact and only deploys missing contracts.

```bash
pnpm --filter @revalon/contracts deploy:amoy
```

The script will:

1. Deploy `MockPUSD` (testnet pUSD with public faucet).
2. Deploy `MockCTF` (mock conditional tokens framework).
3. Deploy `RelayPolicyRegistry`, `RelayVault`, `RelayLendingPool`,
   `RelayLoanManager`, `RelayLiquidationExecutor`.
4. Wire up access-control roles (`LOAN_MANAGER_ROLE`, `EXECUTOR_ROLE`,
   `LIQUIDITY_ROLE`).
5. Set the `policySigner` to `POLICY_SIGNER_ADDRESS`.
6. Seed the lending pool with 5,000 tpUSD from the deployer (testnet only).
7. Patch the root `.env` with all addresses so the API + frontend pick them up.

> **Funding.** Each deploy needs ~0.05 POL. The full suite costs ~0.4 POL.
> Top up `0x69B54db3F0E80Ece0a73ca253DA47A550054C497` from the
> [Polygon Amoy faucet](https://faucet.polygon.technology/) before retrying.

---

## Running tests

```bash
# Hardhat — full lifecycle (deposit → quote → openLoan → repay) + faucet specs
pnpm --filter @revalon/contracts test

# Foundry (with fuzz)
pnpm --filter @revalon/contracts forge:test

# Go — race detector on; covers underwriting, drift, marketsync, faucet
cd services/api && go test ./... -race -count=1

# Frontend unit (Vitest + React Testing Library)
pnpm --filter @revalon/web test

# Frontend E2E (Playwright — chromium-desktop project)
pnpm --filter @revalon/web exec playwright install chromium
pnpm --filter @revalon/web exec playwright test --project=chromium-desktop

# All workspaces typecheck
pnpm -r typecheck

# Web production build smoke
pnpm --filter @revalon/web build
```

The Playwright E2E suite mocks the Go API at the network layer via `page.route()`
fixtures in `apps/web/tests/e2e/fixtures/`, so tests run without a live backend.
Privy is initialised with the real testnet app id but tests never trigger sign-in.

---

## Theme

The brand palette is **vivid lavender on near-black** — the values you can
reach from any component:

| Token                | Hex       | Usage           |
| -------------------- | --------- | --------------- |
| `revalon-700` (deep) | `#6108d9` | Brand deep      |
| `revalon-600` (cta)  | `#9021f5` | Primary CTA     |
| `revalon-500` (mid)  | `#b23df8` | Mid accent      |
| `revalon-400`        | `#d252fd` | Bright accent   |
| `revalon-300`        | `#dd64fc` | Highlight       |
| `revalon-ink`        | `#0a0712` | Page background |
| `revalon-card`       | `#170d27` | Cards           |

All money values are **atomic strings** (USDC has 6 decimals) end-to-end. The
helpers in `@revalon/types/money.ts` (`formatUSDC`, `parseUSDC`) are the only
sanctioned converters. Never use JS `number` for money.

---

## Money & precision (non-negotiable)

- TypeScript: `AtomicAmount = string`. `BigInt(atomic)` for math.
- Go: `pkg/money.Atomic` wraps `*big.Int`. `decimal.Decimal` for fixed-point.
- Postgres: `NUMERIC(78,0)` — bigger than any uint256.
- Wire format: JSON strings always quoted. Backend marshals `Atomic` as
  `"85000000"`. The frontend renders via `formatUSDC` / `<Money>`.

---

## API surface (snapshot)

```
# Health
GET  /healthz

# Portfolio
GET  /api/v1/portfolio/:address
POST /api/v1/portfolio/:address/refresh

# Quotes / Loans
POST /api/v1/quotes                                 (auth)
GET  /api/v1/quotes/:quoteId                        (auth)
GET  /api/v1/loans?borrower=…                       (auth)
GET  /api/v1/loans/:loanId                          (auth)
GET  /api/v1/loans/:loanId/drift                    (auth)
POST /api/v1/loans/open-submissions                 (auth)
GET  /api/v1/loans/:loanId/repay-preview            (auth)  ← repay UX driver
POST /api/v1/loans/:loanId/repay-submission         (auth)

# Pool / earn
GET  /api/v1/pool/stats
GET  /api/v1/pool/apy-history?days=30
GET  /api/v1/pool/position/:address                 (auth)
POST /api/v1/pool/deposit-submission                (auth)
POST /api/v1/pool/withdraw-submission               (auth)

# Liquidation
POST /api/v1/loans/:loanId/liquidation-plan         (auth, admin) ← off-chain draft
POST /api/v1/liquidations/:planId/approve           (auth, admin)
GET  /api/v1/liquidations/:planId                   (auth)

# Kalshi
POST /api/v1/kalshi/api-key                         (auth)
GET  /api/v1/kalshi/positions/:address              (auth)
POST /api/v1/kalshi/portfolio-snapshot              (auth)

# Admin (auth + ADMIN_WALLET_ADDRESSES allowlist on every route)
GET  /api/v1/admin/system-status                    (admin)
GET  /api/v1/admin/markets                          (admin)
POST /api/v1/admin/markets                          (admin)
GET  /api/v1/admin/audit-events                     (admin)
GET  /api/v1/admin/drift/active                     (admin)
GET  /api/v1/admin/categories                       (admin)
POST /api/v1/admin/shadow-analyse                   (admin)
POST /api/v1/admin/loans/:loanId/resync             (admin)

# Admin — invites (frictionless founder invite system)
GET  /api/v1/admin/invites                          (admin)
POST /api/v1/admin/invites                          (admin)  ← single code, optional email
POST /api/v1/admin/invites/bulk                     (admin)  ← up to 50 code-only invites
POST /api/v1/admin/invites/:code/resend             (admin)  ← re-email an existing code

# Admin — testnet liquidation harness (chain != 137 AND keeper wallet loaded)
POST /api/v1/admin/testnet/set-grace-period         (admin)
POST /api/v1/admin/testnet/force-overdue            (admin)
POST /api/v1/admin/testnet/execute-plan             (admin)

# Faucet (testnet only)
GET  /api/v1/faucet/markets
GET  /api/v1/faucet/status/:address
POST /api/v1/faucet/claim                           (auth)
```

All authenticated routes require `Authorization: Bearer <privy_jwt>`. Tokens
are verified against the JWKS at
`https://auth.privy.io/api/v1/apps/cmnxblkbv024a0djjorqeybul/jwks.json`. The
full machine-readable spec lives in `openapi.yaml`.

---

## Repayment, grace period & liquidation pipeline

Loans follow this state machine end-to-end (see
`RelayLoanManager.LoanState` and `packages/types/src/loan.ts::LoanState`):

```
pending → active ─┬─► closed_repaid                        (repayFullAndClose)
                  │
                  └─► overdue ─┬─► closed_repaid           (still allowed in grace)
                               │
                               └─► liquidation_pending ─┬─► closed_liquidated
                                                        └─► closed_bad_debt
```

### Repay path

1. Frontend hits `GET /api/v1/loans/:id/repay-preview`. The backend reads
   `LoanRecord.outstandingDebtAtomic` on-chain, plus the borrower's pUSD/USDC
   balance and `LoanManager` allowance, then returns a `RepayPreview` with
   `needsApproval`, `hasSufficientBalance`, `repayable`, `inGracePeriod` and
   `secondsToGraceEnd`.
2. `RepayLoanModal` orchestrates: optional `ERC20.approve(loanManager, debt)`
   → `LoanManager.repayFullAndClose(loanId)` → POST
   `/repay-submission` so the reconciler can match the receipt faster than its
   next poll. The same path works for `overdue` loans inside their grace window.

### Grace window

- `RelayLoanManager.gracePeriod` (governance-tunable, default **48 h**) starts
  ticking when the keeper calls `markOverdue(loanId)` after maturity.
- The frontend renders `GraceCountdownBanner` from
  `RepayPreview.secondsToGraceEnd` so the borrower sees a live countdown.

### Liquidation path (spec §7 fee waterfall)

When the grace window expires:

1. `MaturityChecker` (in `cmd/keeper`) calls
   `RelayLoanManager.triggerLiquidation(loanId)`. The loan moves to
   `liquidation_pending`.
2. The keeper / OZ Defender Relayer drives the executor:
   - `RelayLiquidationExecutor.openPlan(loanId)` → snapshots fees + emits
     `PlanOpened`.
   - For each leg: `executeMerge` → `executeRedeem` (only if UMA has resolved
     the market, via `MockCTF.payoutDenominator` on testnet) →
     `executeResidualSale` (only when shortfall remains).
   - `finalize(loanId)` → emits `PlanFinalized` and calls
     `RelayLoanManager.closeLiquidated` to apply the waterfall:
     1. **Ops flat fee** (default 0.50 USDC, configurable via
        `system_config.ops_flat_fee_atomic`) routed to
        `PROTOCOL_TREASURY_ADDRESS`.
     2. **Residual % fee** (default 250 bps, configurable via
        `system_config.ops_residual_pct_bps`) from residual sale proceeds.
     3. **Outstanding debt** repaid to `RelayLendingPool`.
     4. **Surplus** (if any) returned to the borrower.
     5. **Shortfall** absorbed by `RelayLendingPool.absorbBadDebt` →
        emits `BadDebtAbsorbed` → loan closes as `closed_bad_debt` with
        `reserveDrawnAtomic` + `lenderHaircutAtomic` recorded.

### Backend wiring

| Component                    | File                                             | Responsibility                                                                                                                            |
| ---------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `loans.Store`                | `services/api/internal/loans/store.go`           | All loan + grace + outcome columns; `BuildRepayPreview` + `MarkOverdue` / `MarkLiquidated`                                                |
| `liquidation.Service`        | `services/api/internal/liquidation/service.go`   | Off-chain plan draft + on-chain event recorders (`RecordPlanOpened`, `RecordStepExecuted`, `RecordPlanFinalized`, `RecordBadDebt`)        |
| `reconciler.Reconciler`      | `services/api/internal/reconciler/reconciler.go` | Decodes `LoanOverdue`, `LiquidationTriggered`, `LoanClosedByLiquidation`, `PlanOpened/Step/Finalized`, `BadDebtAbsorbed` into the DB      |
| `keeperjobs.MaturityChecker` | `services/api/internal/keeperjobs/maturity.go`   | Scans `loans` for `active` past maturity → `markOverdue`; `overdue` past grace → `triggerLiquidation`. Idempotent via `keeper_jobs` table |
| `cmd/keeper`                 | `services/api/cmd/keeper/main.go`                | Long-running keeper binary. Reads `KEEPER_PRIVATE_KEY` for its hot wallet; falls back to read-only mode when unset                        |

### Frontend wiring

| Component                 | File                                         | Responsibility                                                                     |
| ------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| `useRepayLoan`            | `apps/web/src/hooks/useLoans.ts`             | Approve → repay → record-submission state machine                                  |
| `RepayLoanModal`          | `apps/web/src/components/RepayLoanModal.tsx` | Fee breakdown, allowance / balance checks, grace banner                            |
| `GraceCountdownBanner`    | `apps/web/src/app/loans/[loanId]/page.tsx`   | Live countdown, grace-expired warning                                              |
| `LiquidationOutcomePanel` | same file                                    | Recovery / fee / shortfall breakdown for `closed_liquidated` and `closed_bad_debt` |
| `StateBadge`              | same file                                    | Color-coded badges for every state in the machine                                  |

### Test coverage

| Package                | Coverage                             |
| ---------------------- | ------------------------------------ |
| `internal/loans`       | **94.5 %**                           |
| `internal/contracts`   | **94.1 %**                           |
| `internal/keeperjobs`  | **91.7 %**                           |
| `internal/liquidation` | **90.3 %**                           |
| `internal/reconciler`  | 67.7 % (new event handlers 83–100 %) |

Hardhat: `apps/contracts/test/liquidation-flow.test.ts` covers every branch
(grace-period repay, merge-only, redeem-after-UMA-resolve, residual sale, bad
debt). Total: 32 Hardhat tests + Go unit + 4 backend E2E tests
(`internal/reconciler/e2e_test.go`) exercising the full lifecycle.

## Testnet faucet (in-house)

The `/faucet` route is the testnet onboarding flow: a single page that drips 0.5 POL gas, 1,000 pUSD (Polymarket collateral / lending settlement) and 1,000 USDC (Kalshi 20% security deposit) to the connected wallet, plus mints mock CTF positions for the allowlisted Polymarket markets. The whole experience is gas-abstracted from the user's perspective via the dripped POL — UI labels it **"Gas covered by Revalon"**.

- Frontend: `apps/web/src/app/faucet/page.tsx` + `apps/web/src/hooks/useFaucet.ts`
- Backend: `services/api/internal/faucet/{service,handler,repo,wallet}.go`
- Contracts: `apps/contracts/contracts/mocks/{MockPUSD,MockUSDC,MockCTF}.sol`
- Migration: `services/api/migrations/003_faucet.sql`

The faucet is auto-disabled in production: if `DEPLOYER_PRIVATE_KEY` is empty or `CHAIN_ID == 137`, the API does not register the routes.

## Analytics & metrics

Three trackers wired conditionally via env vars (the layout never injects a tag when its ID is empty or a placeholder):

| Env var                         | Loads                                                                  |
| ------------------------------- | ---------------------------------------------------------------------- |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Google Analytics 4                                                     |
| `NEXT_PUBLIC_GTM_ID`            | Google Tag Manager                                                     |
| `NEXT_PUBLIC_HOTJAR_ID`         | Hotjar Tracking Code (paste from `revalonlabs/predex` install snippet) |

Funnel events forwarded to `dataLayer` + `gtag`:

- `wallet_connected`, `wallet_disconnected`
- `faucet_viewed`, `faucet_claim_requested`, `faucet_claim_succeeded`, `faucet_claim_failed`, `faucet_ctf_minted`
- `quote_requested`, `loan_opened`, `loan_repaid`, `pool_deposit`, `pool_withdraw`
- `kalshi_connected`, `market_allowlisted`

The full investor-facing list of metrics + dashboards is in `docs/TESTNET_LAUNCH_CHECKLIST.md`.

## SEO

Per-page metadata, canonicals, OG tags, JSON-LD `Organization` + `WebApplication`, plus `apps/web/src/app/sitemap.ts` and `apps/web/src/app/robots.ts`. Run `pnpm --filter @revalon/web exec playwright test seo.spec.ts` to validate.

## License

All rights reserved · Revalon Finance · 2026
