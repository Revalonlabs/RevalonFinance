# CLAUDE.md — Revalon Finance

# AI Context, Token Optimization & Development Environment Guide

# Applies to: Claude Opus (backend/contracts), Gemini (frontend/UI)

# Cursor reads this file automatically on every conversation.

---

## PROJECT IDENTITY

**Product:** Revalon Finance — Floor-aware lending for Polymarket & Kalshi prediction market traders.
**Chain:** Polygon PoS (Amoy testnet 80002 → mainnet 137)
**Stack:** Go Gin · Next.js 16 · Neon PostgreSQL · Redis · Solidity 0.8.x · Privy.io · AWS KMS
**Status:** Private beta live on Amoy testnet. Core lending loop end-to-end. Kalshi backend complete; frontend placeholder.

---

## Context Management

Critical Rules
NEVER exceed 100k context length
Monitor token usage aggressively throughout the session
Start new sessions proactively when context grows
Deactivate unused MCPs to reduce context overhead

---

## Cross-Platform First

This project MUST work on macOS, Linux, and Windows (WSL2). Follow these rules at all times:

Networking
Both localhost and 127.0.0.1 are acceptable — everything must work with either
NEVER use IPv6 (::1, [::1], etc.) — this project is IPv4 only
If a service resolves localhost to ::1, configure it to use 127.0.0.1 instead
Ports: Next.js 3000, Go API 8080

Package Manager
pnpm only — never use npm or yarn
pnpm install, pnpm dev, pnpm exec, pnpm dlx
Lock file: pnpm-lock.yaml (never package-lock.json)
Turborepo for build orchestration: turbo.json defines the pipeline

Database
Postgres is external (Neon) via DATABASE_URL — NOT in docker-compose
Run migrations: `pnpm migrate` or `cd services/api && make migrate`

---

### Code Quality Standards

Before Writing Code
Verify current file state and existing patterns
Check for variable fonts, existing CSS, component structure
Never assume - always verify what exists
When Issues Arise
Debug systematically - don't guess
Verify assumptions before suggesting solutions
Check actual font files, CSS variables, and component props
Test transitions and animations in context
Frontend Specifics
Verify font capabilities (variable fonts, available weights)
Test CSS transitions with proper properties (transform, opacity, not font-weight)
Use variable font axes correctly when available
Validate hover states and animations actually work

---

### Session Hygiene

When to Start New Session
Context approaching 100k tokens
Major scope change in project
After completing major milestone
When context becomes confused or contradictory

---

### Anti-Patterns to Avoid

❌ Writing code before implementation plan is approved
❌ Assuming file contents without checking
❌ Suggesting solutions without verifying current state
❌ Contradicting yourself when corrected
❌ Continuing when context is bloated
❌ Keeping all MCPs active regardless of need

---

## DEVELOPMENT STATUS (June 2026)

What is built and deployed today:

| Area                    | Status                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| **Smart contracts**     | Deployed to Amoy (80002). Roles wired, markets seeded. No mainnet deployment yet.              |
| **Core lending loop**   | Portfolio → quote → borrow → repay → earn pool — end-to-end on testnet                         |
| **Private beta**        | Invite codes, HMAC JWT gate, chain allowlist, Resend email, `/beta` page                       |
| **Faucet**              | In-house testnet faucet (pUSD, USDC, CTF YES/NO, POL drip)                                     |
| **Admin console**       | `/admin` — system status, markets, audit, drift, invites, testnet liquidation harness          |
| **Reconciler**          | Chain→DB indexer (embedded in API + standalone binary)                                         |
| **Keeper jobs**         | APY snapshots, Kalshi health poll, maturity/liquidation ticks                                  |
| **Dynamic LTV + drift** | Predexy feature sync, per-condition LTV, drift monitor with alerts                             |
| **Realtime**            | SSE streams for loan/pool events; optional viem chain-event fallback                           |
| **RPC proxy**           | Browser never calls Alchemy directly — all chain traffic via `/api/v1/rpc`                     |
| **Kalshi**              | Backend complete (API key storage, health poll, portfolio snapshot). Frontend is "Coming soon" |
| **Monitoring**          | Sentry, GA4, Posthog, vault reconciler, security webhook alerts                                |
| **Testing**             | 31 Vitest unit tests, 8 Playwright e2e specs, Go unit tests, Hardhat contract tests            |
| **CI/CD**               | GitHub Actions (ci, cd, security). GHCR images. Optional DigitalOcean deploy                   |

Amoy deployment (`apps/contracts/deployments/amoy.json`, 2026-05-27):

- MockPUSD/SettlementAsset: `0xc5042012c7B52652624f8Eb1aF8cf250C28f8262`
- MockUSDC: `0xF601D012f6064181E585d5AE62B9A9b120dc2B20`
- MockCTF: `0x22A41bBc9DBE12D8867692eCc9630FF38C10BB63`
- RelayPolicyRegistry: `0xC81Be2Be61736C587eeF7EdB64efD2cE83d70cd0`
- RelayVault: `0x4D2E40f01F9cc82C622f42A4913D492A40d17eEE`
- RelayLendingPool: `0xF8e79fad3557C7c30996BB61cbB9dd39cB33864d`
- RelayLoanManager: `0xA65FB0a758251f0783180Aa374f0744Ccb92D1c9`
- RelayLiquidationExecutor: `0x110F2A01f2291769f27543425fdd5627bc0766f9`

Not yet built:

- Mainnet deployment (`polygon.json` does not exist)
- Kalshi frontend integration
- Rewards backend (UI-only placeholder pages exist)
- OpenAPI spec is partial (missing invites/faucet/streams routes)

---

## MONOREPO ARCHITECTURE

### Why Docker + pnpm workspaces + monorepo? Yes — this is the right choice.

| Problem                                             | Without this setup                   | With this setup                                          |
| --------------------------------------------------- | ------------------------------------ | -------------------------------------------------------- |
| Shared TypeScript types (Loan, Quote, AtomicAmount) | Copy-pasted, drift guaranteed        | Single `@revalon/types` package, one source of truth     |
| Contract ABIs in frontend                           | Manual copy after every compile      | `@revalon/contracts` exports ABIs automatically on build |
| Cross-platform dev (Mac M1, Windows, Linux CI)      | "Works on my machine"                | `docker compose up` — identical on every machine         |
| Go backend context for AI                           | Separate repo = no cross-referencing | Same repo = AI sees all layers at once                   |
| New dev onboarding                                  | Hours of setup                       | `pnpm install && pnpm dev` — done in minutes             |

**pnpm workspaces** manage all JS/TS packages.
**Go** uses its own `go.mod` at `services/api/` — not a pnpm workspace but lives in the same repo.
**Turbo** caches builds and runs workspaces in parallel.

---

## MONOREPO FOLDER STRUCTURE

```
revalonfinance/                      ← git root
├── CLAUDE.md                        ← this file (Cursor reads automatically)
├── .env.example                     ← env template — commit this, never .env
├── openapi.yaml                     ← OpenAPI spec (~27 endpoints, partial)
├── docker-compose.yml               ← redis + api (+ optional web profile)
├── docker-compose.prod.yml          ← production overrides
├── pnpm-workspace.yaml
├── package.json                     ← root scripts (dev, dev:full, migrate, etc.)
├── turbo.json
│
├── apps/
│   ├── web/                         ← Next.js 16 frontend (@revalon/web)
│   │   ├── src/app/                 ← App Router pages (see Frontend Context)
│   │   ├── src/components/        ← UI components, BetaGate, TxDrawer, Shell
│   │   ├── src/hooks/             ← wagmi + TanStack Query hooks
│   │   ├── src/lib/               ← api client, realtime, analytics, privy
│   │   ├── src/actions/           ← Server Actions (quotes, etc.)
│   │   ├── tests/unit/            ← 31 Vitest test files
│   │   ├── tests/e2e/             ← 8 Playwright specs
│   │   ├── sentry.*.config.ts     ← Sentry client/server/edge
│   │   └── public/sw.js             ← PWA service worker
│   │
│   └── contracts/                   ← Hardhat + Foundry config (@revalon/contracts)
│       ├── contracts/               ← Relay*.sol + mocks
│       ├── test/                    ← Hardhat tests (6 files)
│       ├── scripts/                 ← deploy, verify, export-abis
│       └── deployments/amoy.json    ← Amoy addresses (only network deployed)
│
├── packages/
│   ├── types/                       ← @revalon/types (money, loan, pool, portfolio,
│   │                                ←   kalshi, liquidation, admin, faucet, invite, schemas)
│   ├── sdk/                         ← @revalon/sdk (typed API client, all namespaces)
│   └── ui/                          ← @revalon/ui (MoneyDisplay, HealthBar, Card, etc.)
│
├── services/
│   └── api/                         ← Go Gin backend (NOT a pnpm workspace)
│       ├── cmd/api/                 ← Main HTTP server (+ embedded reconciler)
│       ├── cmd/reconciler/          ← Standalone chain→DB indexer
│       ├── cmd/keeper/              ← APY, Kalshi poll, maturity/liquidation
│       ├── cmd/sendtestinvite/      ← CLI to mint + email test invite
│       ├── internal/                ← 27 packages (see Go Backend Context)
│       ├── pkg/                     ← money, ethutil, httpx
│       └── migrations/              ← 001–009 SQL migrations
│
├── docs/                            ← Ops checklists
│   ├── ADMIN_OPERATIONS.md
│   ├── DEVSECOPS_CHECKLIST.md
│   ├── LINUX_QUICKSTART.md
│   ├── MAINNET_FLIP_CHECKLIST.md
│   └── TESTNET_LAUNCH_CHECKLIST.md
│
├── docker/                          ← Custom Redis image + web entrypoint script
├── scripts/                         ← wait-for-api.mjs (dev bootstrap)
└── .github/workflows/               ← ci.yml, cd.yml, security.yml
```

---

## pnpm-workspace.yaml

```yaml
packages:
  - 'apps/*'
  - 'packages/*'
  # services/api is Go — intentionally excluded from pnpm workspaces
```

---

## ROOT package.json

```json
{
  "name": "revalon",
  "private": true,
  "version": "0.1.0",
  "scripts": {
    "dev": "pnpm dev:clean && docker compose up -d redis api && node scripts/wait-for-api.mjs && pnpm --filter @revalon/web dev",
    "dev:full": "REVALON_USE_POLLING=false pnpm dev:clean && REVALON_USE_POLLING=false docker compose --profile web up -d && node scripts/wait-for-api.mjs && docker compose logs -f web",
    "dev:web": "pnpm --filter @revalon/web dev",
    "dev:api": "docker compose up redis api",
    "dev:stop": "docker compose --profile web down",
    "dev:contracts": "pnpm --filter @revalon/contracts node",
    "build": "pnpm turbo build",
    "test": "pnpm --filter @revalon/contracts test && cd services/api && go test ./...",
    "lint": "pnpm turbo lint",
    "typecheck": "pnpm turbo typecheck",
    "format": "prettier --write . --ignore-unknown",
    "contracts:compile": "pnpm --filter @revalon/contracts compile",
    "contracts:deploy:amoy": "pnpm --filter @revalon/contracts deploy:amoy",
    "contracts:deploy:main": "pnpm --filter @revalon/contracts deploy:mainnet",
    "contracts:verify:amoy": "pnpm --filter @revalon/contracts verify:amoy",
    "migrate": "cd services/api && make migrate",
    "clean": "pnpm turbo clean && rm -rf node_modules"
  },
  "engines": {
    "node": ">=22.0.0",
    "pnpm": ">=10.0.0"
  },
  "packageManager": "pnpm@10.7.1"
}
```

**Dev workflow:**

- **8 GB Mac (recommended):** `pnpm dev` — api+redis in Docker, web on host
- **32 GB Linux:** `pnpm dev:full` — entire stack in Docker including web
- **Linux HMR tip:** export `REVALON_USE_POLLING=false` for native inotify (no polling tax)

---

## DOCKER COMPOSE — LOCAL DEV STACK

Postgres is external (Neon via DATABASE_URL). Compose runs Redis + API only by default.

```yaml
# docker-compose.yml — simplified view
services:
  redis:
    build: ./docker/redis # Custom image, 128MB maxmemory, LRU, no persistence
    ports: ['6379:6379']

  api:
    build: ./services/api # Go + air hot-reload
    ports: ['8080:8080']
    env_file: [.env]
    environment:
      - REDIS_URL=redis://redis:6379
      - GO_ENV=development
      - GOMEMLIMIT=512MiB
      - CGO_ENABLED=0
    healthcheck: GET /healthz
    depends_on: [redis]

  web: # Profile 'web' only — opt-in
    profiles: ['web']
    build: apps/web/Dockerfile.dev
    ports: ['3000:3000']
    mem_limit: 6g # Do NOT run on 8GB Mac — use host web instead
    command: pnpm --filter @revalon/web run dev:docker
```

**Not in compose:** Postgres (Neon), Hardhat node (use `pnpm dev:contracts` locally if needed)

---

## DOCKERFILES

### services/api/Dockerfile.dev — Go with air hot-reload

```dockerfile
FROM golang:1.25-alpine
RUN go install github.com/air-verse/air@latest
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
EXPOSE 8080
CMD ["air", "-c", ".air.toml"]
```

### services/api/Dockerfile — Production (distroless, no shell)

```dockerfile
FROM golang:1.25-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o /api ./cmd/api

FROM gcr.io/distroless/static-debian12
COPY --from=builder /api /api
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/api"]
```

### apps/web/Dockerfile.dev — Next.js hot-reload

Uses `dev:docker` script (`next dev --webpack`) — Turbopack stalls inside Docker bind mounts.

### apps/web/Dockerfile — Production (multi-stage, standalone output)

Builds types → sdk → ui → web. Outputs standalone Next.js server.

---

## CROSS-PLATFORM SETUP

### Install once per machine

| Tool           | Mac                                            | Windows (WSL2)                  | Linux                   |
| -------------- | ---------------------------------------------- | ------------------------------- | ----------------------- |
| Docker Desktop | `brew install --cask docker`                   | docker.com/desktop              | `apt install docker.io` |
| Node.js 22+    | `brew install node@22`                         | `nvm install 22` in WSL2        | `nvm install 22`        |
| pnpm 10+       | `corepack enable`                              | `corepack enable`               | `corepack enable`       |
| Go 1.25        | `brew install go`                              | `apt install golang-go` in WSL2 | `apt install golang-go` |
| Foundry        | `curl -L https://foundry.paradigm.xyz \| bash` | In WSL2 terminal                | same                    |

### First-time setup (any machine)

```bash
git clone https://github.com/revalon/revalon && cd revalon
cp .env.example .env          # fill in Neon DATABASE_URL, Alchemy, Privy, KMS values
pnpm install                  # installs all workspaces at once
pnpm migrate                  # run DB migrations against Neon
pnpm dev                      # api+redis in Docker, web on host

# Services:
# Frontend:  http://localhost:3000
# Go API:    http://127.0.0.1:8080
# Postgres:  Neon (external, via DATABASE_URL)
# Redis:     localhost:6379
```

### Daily commands

```bash
pnpm dev                              # start api+redis + host web (recommended)
pnpm dev:full                         # entire stack in Docker (Linux/32GB)
pnpm dev:stop                         # stop all compose services
pnpm dev:logs                         # tail api + redis logs
pnpm migrate                          # run DB migrations

pnpm --filter @revalon/contracts test # Hardhat tests
pnpm contracts:deploy:amoy            # deploy to Polygon Amoy
pnpm typecheck                        # typecheck all workspaces
cd services/api && go test ./...      # Go unit tests
pnpm --filter @revalon/web test       # Vitest unit tests
pnpm --filter @revalon/web test:e2e   # Playwright e2e
```

### Key .env vars (see `.env.example` for full list)

```bash
# Chain (SERVER-SIDE ONLY — browser uses /api/v1/rpc proxy)
CHAIN_ID=80002
RPC_URL_PRIMARY=https://polygon-amoy.g.alchemy.com/v2/YOUR_KEY
DATABASE_URL=postgresql://user:pass@host:5432/db?sslmode=require  # Neon
REDIS_URL=redis://localhost:6379

# Contracts (filled after deployment — also NEXT_PUBLIC_* for browser)
LOAN_MANAGER_ADDRESS=
LENDING_POOL_ADDRESS=
VAULT_CONTRACT_ADDRESS=

# Auth
PRIVY_APP_ID=
PRIVY_APP_SECRET=

# Private beta
INVITE_SIGNING_KEY=
ADMIN_WALLET_ADDRESSES=
RESEND_API_KEY=

# Faucet (testnet)
FAUCET_PUSD_ATOMIC=1000000000
FAUCET_COOLDOWN_SECONDS=86400

# Keeper (liquidation lifecycle)
KEEPER_PRIVATE_KEY=

# Frontend
NEXT_PUBLIC_API_URL=http://127.0.0.1:8080
NEXT_PUBLIC_CHAIN_ID=80002
NEXT_PUBLIC_BETA_GATE_DISABLED=1    # skip beta gate locally
```

---

## WINDOWS WSL2 NOTES

- Always clone inside WSL2 (not on the Windows filesystem): `cd ~ && git clone ...`
- Set line endings: `git config --global core.autocrlf input`
- Run all commands from the WSL2 terminal, not PowerShell/CMD.
- Docker Desktop integrates with WSL2 automatically — no extra config.
- Install Foundry inside WSL2, not on Windows directly.

## MAC M1/M2 (ARM) NOTES

- Docker Desktop handles Rosetta 2 emulation automatically. No changes needed.
- **Do NOT run web container on 8GB Mac** — use `pnpm dev` (web on host).
- Docker Desktop VM memory: Settings → Resources → Memory → 3 GiB recommended.
- Foundry detects ARM and downloads the correct binary automatically.

## LINUX / CI (GitHub Actions) NOTES

```yaml
# .github/workflows/ci.yml — 3 jobs on PR/push to main/develop
- Web: typecheck, lint, prettier, vitest, Next.js build
- Contracts: compile + Hardhat tests
- API: gofmt, go vet, go test ./...
```

---

## TURBO CONFIG

```json
{
  "$schema": "https://turbo.build/schema.json",
  "globalDependencies": ["**/.env"],
  "tasks": {
    "build": { "dependsOn": ["^build"], "outputs": [".next/**", "dist/**", "artifacts/**"] },
    "typecheck": { "dependsOn": ["^build"] },
    "lint": {},
    "test": { "dependsOn": ["^build"], "cache": false },
    "dev": { "cache": false, "persistent": true },
    "clean": { "cache": false }
  }
}
```

---

## SHARED TYPES PATTERN

Every type that crosses the API boundary lives in `@revalon/types`. Never duplicate.

```typescript
// packages/types/src/money.ts
export type AtomicAmount = string; // "85000000" = 85.000000 USDC

export function formatUSDC(atomic: AtomicAmount): string {
  const n = BigInt(atomic);
  return `${n / 1_000_000n}.${(n % 1_000_000n).toString().padStart(6, '0')}`;
}

// All type modules:
// money.ts, loan.ts, portfolio.ts, pool.ts, kalshi.ts, liquidation.ts,
// admin.ts, faucet.ts, invite.ts, schemas.ts (Zod form schemas)
```

`@revalon/types` build runs `tsc --noEmit` (no compiled dist).

---

## HOW AI SHOULD USE THE MONOREPO

Always specify the workspace path when generating code:

| Path                           | What goes here                   | Key rules                             |
| ------------------------------ | -------------------------------- | ------------------------------------- |
| `apps/web/src/...`             | Next.js pages, components, hooks | Tailwind, Wagmi, `@revalon/types`     |
| `apps/contracts/contracts/...` | Solidity contracts               | OZ imports, ReentrancyGuard, CEI      |
| `packages/types/src/...`       | TypeScript types only            | No runtime deps. Money = AtomicAmount |
| `packages/sdk/src/...`         | Typed fetch client               | References `@revalon/types` only      |
| `packages/ui/src/...`          | React components                 | Tailwind, references `@revalon/types` |
| `services/api/internal/...`    | Go business logic                | decimal.Decimal, pgx, no ORM          |

Always use workspace imports — never relative paths across workspaces:

```typescript
import { Loan, AtomicAmount, formatUSDC } from '@revalon/types';
import { RevalonClient } from '@revalon/sdk';
import { MoneyDisplay, HealthBar } from '@revalon/ui';
```

---

## AI MODEL ROUTING (token ROI)

| Task                                                 | Model               |
| ---------------------------------------------------- | ------------------- |
| Solidity — contract logic, security                  | Claude Opus         |
| Go — underwriting, liquidation, quote signing        | Claude Opus         |
| Security review, threat modelling                    | Claude Opus         |
| DB schema design, financial calculations             | Claude Opus         |
| Go boilerplate — structs, interfaces, route handlers | Claude Sonnet/Haiku |
| SQL migration files                                  | Claude Sonnet/Haiku |
| Unit test scaffolding                                | Claude Sonnet/Haiku |
| Next.js components, Tailwind styling                 | Gemini              |
| TanStack Query hooks, Wagmi interactions             | Gemini              |
| Shared UI components (`@revalon/ui`)                 | Gemini              |
| Chart components, layout iteration                   | Gemini              |

---

## ALWAYS INCLUDE IN EVERY PROMPT

```
Project: Revalon Finance — prediction market lending on Polygon PoS (Amoy testnet live)
Monorepo: pnpm workspaces. Packages: @revalon/web, @revalon/contracts, @revalon/types, @revalon/sdk, @revalon/ui. Go backend at services/api.
Money rule: ALL amounts are BIGINT atomic units (6 decimals). decimal.Decimal in Go. AtomicAmount (string) in TypeScript. NEVER float64 or JS number.
Auth: Privy.io JWT. Every protected route calls privy.VerifyToken(token).
Signing: Policy signer in AWS KMS. Never raw private key in code.
DB: Neon PostgreSQL. Hand-written pgx SQL. No ORM. $1 parameterised queries only.
RPC: Browser NEVER calls Alchemy directly — all chain traffic via /api/v1/rpc proxy.
Imports: always @revalon/* — never relative imports across workspaces.
Beta: Private beta gate active. Set NEXT_PUBLIC_BETA_GATE_DISABLED=1 for local dev.
```

---

## SMART CONTRACT CONTEXT

```
Contracts (Polygon Amoy testnet → Polygon mainnet):
- RelayVault: holds ERC-1155 + USDC. No business logic. Access-controlled release.
- RelayLoanManager: 7-guard quote verification, openLoan, repayFullAndClose.
- RelayPolicyRegistry: policySigner, LTV params, systemMode, caps. 48h timelock + 3-of-5 Gnosis Safe.
- RelayLiquidationExecutor: merge → redeem → sell in order. OZ Defender Relayer calls this.
- RelayLendingPool: USDC deposits, rlUSDC token, accrueYield(). Fee split 60/30/10.
- MockCTF (testnet): mintTestPositions(), reportPayouts(), mirrors Gnosis CTF exactly.
- MockPUSD / MockUSDC: testnet settlement and Kalshi deposit assets.

Hardhat tests: beta-allowlist, full-flow, liquidation-flow, mock-ctf-faucet, mock-pusd, mock-usdc
Scripts: deploy.ts, verify.ts, export-abis.ts, tasks/bad-debt-test.ts

Security NON-NEGOTIABLE:
- ReentrancyGuard on every external-calling function.
- Checks-Effects-Interactions. Never call external before updating state.
- consumedQuoteHash[hash] and consumedNonce[addr][nonce] — no replay attacks.
- LTV from off-chain signed snapshot only — never real-time reads (flash loan resistance).
- perBorrowerCap and globalCap enforced on-chain in LoanManager.
```

---

## GO BACKEND CONTEXT

```
Monorepo path: services/api/
Go version: 1.25.0
Module: github.com/revalon/api

Binaries (cmd/):
  api            — Main HTTP server; runs migrations, reconciler goroutine, drift monitor,
                   feature sync, APY keeper, vault reconciler
  reconciler     — Standalone chain→DB indexer (prod isolation)
  keeper         — APY snapshots (hourly), Kalshi health poll (60s), maturity/liquidation (30s)
  sendtestinvite — CLI to mint + email test invite via Resend

internal/ packages (27):
  config, contracts, db, drift, faucet, httpapi, invites, kalshi, keeperjobs,
  lendingpool, liquidation, loans, markets, marketsync, middleware, monitoring,
  portfolio, quotes, reconciler, rpcproxy, signer, streams, testdb, underwriting, userprofile

pkg/: money, ethutil, httpx

Key libraries:
  github.com/shopspring/decimal     — ALL money math
  github.com/ethereum/go-ethereum   — chain reads, ABI bindings (abigen)
  github.com/jackc/pgx/v5           — postgres, $1 params
  github.com/redis/go-redis/v9      — cache, rate limiting, asynq-style jobs
  go.uber.org/zap                   — structured JSON logging
  github.com/gin-gonic/gin          — HTTP router
  github.com/aws/aws-sdk-go-v2/service/kms — policy signer
  github.com/lestrrat-go/jwx/v2     — Privy JWT verification

Quote signing flow:
  Quote struct → abi.encode → keccak256 → kms.Sign(keyId, digest) → (r,s,v)
  Raw private key NEVER in application memory.

Makefile targets: dev, build, api, reconciler, keeper, test, fmt, vet, migrate
```

---

## API ROUTES REFERENCE

All routes under `/api/v1`. Protected routes require Privy JWT. Admin routes add wallet allowlist.

```
GET  /healthz

POST /api/v1/rpc                          ← same-origin JSON-RPC proxy (no Alchemy key in browser)

GET  /api/v1/public/stats                 ← investor traction metrics

GET  /api/v1/portfolio/:address
POST /api/v1/portfolio/:address/refresh

POST /api/v1/quotes
GET  /api/v1/quotes/:quoteId

GET  /api/v1/loans
GET  /api/v1/loans/:loanId
GET  /api/v1/loans/:loanId/drift
POST /api/v1/loans/open-submissions
GET  /api/v1/loans/:loanId/repay-preview
POST /api/v1/loans/:loanId/repay-submission

GET  /api/v1/pool/stats
GET  /api/v1/pool/apy-history
GET  /api/v1/pool/position/:address
POST /api/v1/pool/deposit-submission
POST /api/v1/pool/withdraw-submission

POST /api/v1/kalshi/api-key
GET  /api/v1/kalshi/positions/:address
POST /api/v1/kalshi/portfolio-snapshot

POST /api/v1/loans/:loanId/liquidation-plan
POST /api/v1/liquidations/:planId/approve
GET  /api/v1/liquidations/:planId

GET  /api/v1/me/profile
PUT  /api/v1/me/profile

POST /api/v1/invites/redeem             ← public
POST /api/v1/invites/verify             ← auth
POST /api/v1/invites/restore            ← auth
POST /api/v1/admin/invites              ← admin
POST /api/v1/admin/invites/bulk
POST /api/v1/admin/invites/:code/resend
GET  /api/v1/admin/invites

GET  /api/v1/faucet/markets
GET  /api/v1/faucet/status/:address
POST /api/v1/faucet/claim

GET  /api/v1/streams/loans              ← SSE
GET  /api/v1/streams/admin              ← SSE

POST /api/v1/admin/loans/:loanId/resync
GET  /api/v1/admin/system-status
GET|POST /api/v1/admin/markets
GET  /api/v1/admin/audit-events
GET  /api/v1/admin/drift/active
GET  /api/v1/admin/categories
POST /api/v1/admin/shadow-analyse

POST /api/v1/admin/testnet/set-grace-period   ← testnet only (chain 137 blocked)
POST /api/v1/admin/testnet/force-overdue
POST /api/v1/admin/testnet/execute-plan
```

Global + per-endpoint rate limiting via Redis. Security webhook for P0/P1 alerts.

---

## DATABASE SCHEMA (migrations 001–009)

| Migration                   | Summary                                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 001_init                    | Core: markets, portfolio_snapshots, quotes, loans, loan_collateral, loan_events, kalshi_collateral, liquidation_plans/steps, lender_positions, pool_state, pool_apy_points, kalshi_api_keys, audit_events, reconciler_state, system_config |
| 002_dynamic_ltv             | market_features_cache, ltv_decisions, drift_states, drift_alerts, pool_category_state                                                                                                                                                      |
| 003_faucet                  | faucet_claims ledger                                                                                                                                                                                                                       |
| 004_seed_testnet_markets    | Seed MockCTF markets for faucet                                                                                                                                                                                                            |
| 005_user_profiles           | user_profiles (Privy display names)                                                                                                                                                                                                        |
| 006_loan_fee_ledger         | Origination fee accounting                                                                                                                                                                                                                 |
| 007_liquidation_keeper      | Expanded loan states, keeper_jobs, bad_debt_ledger, uma_requests                                                                                                                                                                           |
| 008_lender_pool_submissions | Receipt-based pool deposit/withdraw fast-path                                                                                                                                                                                              |
| 009_invites                 | Private-beta invites table                                                                                                                                                                                                                 |

**audit_events:** INSERT only — never UPDATE or DELETE.

---

## FRONTEND CONTEXT (for Gemini)

```
Monorepo path: apps/web/src/
Framework: Next.js 16.2 App Router, React 19
Shared: @revalon/types, @revalon/sdk, @revalon/ui
Style: Tailwind. Dark bg (#0a0a0a). Monospace numbers. Hot-pink CTAs (#F43F5E).
Wallet: Privy.io + Wagmi v2 + viem
State: TanStack Query (with IDB persistence). useQuery for reads. useMutation for writes.
Money: ALWAYS AtomicAmount (string). Use formatUSDC() to display. NEVER JS number.
Server Actions: next-safe-action + Zod for loan/deposit submit flows.
Chain: Polygon Amoy (80002) testnet → Polygon mainnet (137).
API: proxied via Next.js rewrites → /api/v1/* → Go API at 8080.
RPC: ALL chain reads/writes via same-origin /api/v1/rpc — NEVER call Alchemy from browser.
Realtime: SSE via RealtimeProvider → /api/v1/streams/loans. Optional viem chain-event fallback.
Monitoring: Sentry (@sentry/nextjs), Posthog, GA4, web vitals.
PWA: Service worker (sw.js), offline banner, /offline fallback page.

Routes:
  /                    → redirects to /portfolio
  /portfolio           → main dashboard
  /borrow              → borrow flow
  /earn, /earn/positions → lender deposit/withdraw + positions
  /loans, /loans/:id   → loan list + detail
  /faucet              → testnet faucet UI
  /settings            → profile, wallet, theme, integrations
  /beta                → private-beta invite redemption
  /admin               → admin console (wallet allowlist gate)
  /analytics           → public investor/traction metrics
  /kalshi              → "Coming soon" placeholder
  /rewards/*           → UI-only gamification (no backend)
  /offline             → PWA offline fallback

Key components:
  BetaGate.tsx         — blocks all routes except /beta, /analytics; HMAC JWT from invite
  TxDrawer.tsx         — transaction state machine with receipt recovery
  RealtimeProvider.tsx — SSE + optional chain-event watcher
  Shell.tsx            — app chrome, nav, RealtimeIndicator
  RepayLoanModal.tsx   — repay flow
  InviteManager.tsx    — admin invite CRUD
  TestnetTools.tsx     — admin liquidation harness

Tests:
  31 Vitest files in tests/unit/
  8 Playwright e2e: landing, borrow-flow, loan-lifecycle, faucet, admin-guard,
                      wrong-wallet, accessibility, seo
```

---

## KALSHI CONTEXT

```
NOT a blockchain. CFTC-regulated exchange. No ERC-1155. No on-chain custody possible.
Integration: API attestation + 20% on-chain USDC security deposit in RelayVault.
Sandbox: https://demo.kalshi.co (testnet)
Production: https://api.kalshi.com (set via KALSHI_BASE_URL)
API keys: AES-256 + KMS envelope encryption. Read-only scope only.
Health monitor: keeper binary, 60-second poll. Margin call if position drops >10%.
LTV: floor 70% (vs 85% Polymarket), risk 15% (vs 25%). Fee premium +0.5%.

Backend status: COMPLETE — API key storage, health poll, portfolio snapshot, margin logic.
Frontend status: PLACEHOLDER — /kalshi shows "Coming soon". Do not wire UI until product ready.
```

---

## PRIVATE BETA / INVITES

```
Flow: Admin creates invite → Resend email with redeem link → user hits /beta →
      POST /api/v1/invites/redeem → HMAC JWT stored in cookie → BetaGate allows app access.
Chain allowlist: deployer wallet grants beta borrowers on-chain via LoanManager.
Admin bypass: wallets in ADMIN_WALLET_ADDRESSES skip the gate.
Local dev: NEXT_PUBLIC_BETA_GATE_DISABLED=1 or connect admin wallet.
Env: INVITE_SIGNING_KEY, RESEND_API_KEY, RESEND_FROM_EMAIL, APP_BASE_URL, INVITE_CODE_TTL_HOURS
CLI: cmd/sendtestinvite — mint + email a test invite
```

---

## FAUCET (TESTNET)

```
In-house faucet for Amoy testnet onboarding. Not available on mainnet.
Claims: pUSD, USDC, CTF YES/NO positions, POL drip from deployer wallet.
Cooldown: FAUCET_COOLDOWN_SECONDS (default 86400 = 24h).
Routes: GET /faucet/markets, GET /faucet/status/:address, POST /faucet/claim
Frontend: /faucet page, useFaucet.ts hook
Disable POL drip: FAUCET_POL_DISABLED=1
```

---

## REALTIME / SSE

```
Hub: services/api/internal/streams/
Routes: GET /api/v1/streams/loans, GET /api/v1/streams/admin
Frontend: RealtimeProvider.tsx subscribes to SSE; pushes loan/pool updates in <200ms.
Fallback: NEXT_PUBLIC_CHAIN_EVENT_WATCHER=1 enables viem watchContractEvent (off by default — polls eth_getLogs).
Publishers: reconciler, fast-path repay/deposit submissions.
Dev: STREAMS_ALLOW_ANON=1 allows anonymous SSE in development.
```

---

## RECONCILER & KEEPER

```
Reconciler (services/api/internal/reconciler/):
  - Indexes LoanManager + LendingPool events from chain → DB
  - Embedded in API binary (goroutine) + standalone cmd/reconciler for prod
  - Disable in dev: RECONCILER_DISABLED=1 (saves Alchemy quota)
  - Tune: RECONCILER_POLL_INTERVAL_SECONDS, RECONCILER_MAX_BLOCKS_PER_POLL,
          RECONCILER_POOL_SYNC_EVERY_N

Keeper (services/api/cmd/keeper/):
  - APY snapshots (hourly)
  - Kalshi health poll (60s)
  - Maturity checker: markOverdue(), triggerLiquidation() (30s default)
  - Requires KEEPER_PRIVATE_KEY with LM_KEEPER_ROLE on LoanManager

Drift monitor (services/api/internal/drift/):
  - Resolution Probability Drift alerts
  - Predexy feature sync → market_features_cache
  - Tune: DRIFT_BASE_INTERVAL_SECONDS, DRIFT_FAST_INTERVAL_SECONDS, PREDEXY_BASE_URL
```

---

## TESTING

```
Contracts:  pnpm --filter @revalon/contracts test  (Hardhat, 6 test files)
Go API:     cd services/api && go test ./...
Web unit:   pnpm --filter @revalon/web test        (Vitest, 31 files)
Web e2e:    pnpm --filter @revalon/web test:e2e   (Playwright, 8 specs)
CI:         .github/workflows/ci.yml — all three on PR/push
Security:   .github/workflows/security.yml — TruffleHog, govulncheck, Slither (non-blocking)
```

---

## CI/CD

```
ci.yml       — PR/push to main/develop: web typecheck+lint+test+build, contracts, api
cd.yml       — Push to main: build/push revalon-api + revalon-web to GHCR
               Optional DigitalOcean SSH deploy via workflow_dispatch
security.yml — Env hygiene, secret patterns, TruffleHog, NEXT_PUBLIC_ audit, govulncheck
```

---

## WHAT NOT TO DO

- **DO NOT** use float64 or JS number for money. Ever.
- **DO NOT** write SQL with string concatenation. Ever.
- **DO NOT** store private keys in env vars, .env files, or code (except testnet deployer/keeper in .env).
- **DO NOT** call external contracts before updating state (CEI violation).
- **DO NOT** add ORM (GORM, ent, etc.). Hand-written pgx only.
- **DO NOT** omit ReentrancyGuard on any external-calling Solidity function.
- **DO NOT** use Opus for boilerplate — use Sonnet/Haiku.
- **DO NOT** use `any` in TypeScript for money or chain data.
- **DO NOT** call Alchemy or any RPC from the frontend — backend proxies all chain traffic via `/api/v1/rpc`.
- **DO NOT** set NEXT*PUBLIC_RPC_URL*\* — removed; browser uses same-origin proxy only.
- **DO NOT** UPDATE or DELETE from `audit_events`. INSERT only.
- **DO NOT** install packages at repo root. Install in the correct workspace.
- **DO NOT** use relative imports across workspace boundaries. Always `@revalon/*`.
- **DO NOT** run web Docker container on 8GB Mac — OOMs. Use `pnpm dev` (host web).
- **DO NOT** assume local Postgres — DATABASE_URL points to Neon.

---

## TOKEN-SAVING PROMPT TEMPLATES

### New Go function

```
Workspace: services/api/internal/[package]
Task: [one sentence]
Input types: [use decimal.Decimal for money]
Output types:
Constraints: [pure function | pgx parameterised | no external calls in underwriting]
```

### New Solidity function

```
Workspace: apps/contracts/contracts/[Contract].sol
Task: [one sentence]
Must have: ReentrancyGuard | CEI pattern | access control modifier
```

### New React component (Gemini)

```
Workspace: apps/web/src/components/[Name].tsx
Purpose: [one sentence]
Data: import { [Type] } from '@revalon/types' | useQuery via @revalon/sdk GET /api/v1/[path]
Money: use formatUSDC(atomicAmount) — never JS number
Style: dark bg, monospace numbers, #F43F5E CTAs, Tailwind only
```

### New API endpoint

```
Workspace: services/api/internal/ + cmd/api/
Endpoint: [METHOD] /api/v1/[path]
Auth: [public | Privy JWT | admin]
Input: [fields — decimal.Decimal for money in Go, AtomicAmount string in response JSON]
Output: [fields]
DB tables: [list]
Side effects: [none | audit event | SSE publish | keeper job]
```

### New shared type

```
Workspace: packages/types/src/[file].ts
Type name: [Name]
Fields: [list — money fields use AtomicAmount (string)]
Consumed by: [web | sdk | ui | all]
```

### New SQL migration

```
Workspace: services/api/migrations/[NNN]_[name].sql
Tables affected: [list]
Rules: $1 params in Go queries | audit_events INSERT only | no ORM
```

---

## GEMINI NOTES (frontend sessions)

1. Paste the **Frontend Context** block above first.
2. Specify exact file path: `apps/web/src/...`
3. Say: `"Import types from '@revalon/types', client from '@revalon/sdk', components from '@revalon/ui'."`
4. Say: `"Money is AtomicAmount (string). Use formatUSDC() to display. Never JS number."`
5. Say: `"Use TanStack Query useQuery/useMutation. Never fetch directly."`
6. Say: `"Dark bg (#0a0a0a), monospace numbers, pink CTAs (#F43F5E), Tailwind only."`
7. Say: `"wagmi useWriteContract + useReadContract. Chain Polygon (80002 testnet, 137 mainnet)."`
8. Say: `"All RPC via /api/v1/rpc proxy — never call Alchemy from browser."`
9. Say: `"BetaGate is active — set NEXT_PUBLIC_BETA_GATE_DISABLED=1 for local dev."`

---

## OPS DOCS

Reference these for launch and operations (do not duplicate in prompts):

| Doc                                | Purpose                        |
| ---------------------------------- | ------------------------------ |
| `docs/TESTNET_LAUNCH_CHECKLIST.md` | Amoy testnet launch steps      |
| `docs/MAINNET_FLIP_CHECKLIST.md`   | Mainnet migration checklist    |
| `docs/ADMIN_OPERATIONS.md`         | Admin console operations guide |
| `docs/DEVSECOPS_CHECKLIST.md`      | Security review checklist      |
| `docs/LINUX_QUICKSTART.md`         | Linux-specific dev setup       |

---

_Drop this file at the repo root. Cursor reads it automatically on every conversation._
_Last updated: June 2026_
