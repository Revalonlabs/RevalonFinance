# CLAUDE.md — Revalon Finance

# AI Context, Token Optimization & Development Environment Guide

# Applies to: Claude Opus (backend/contracts), Gemini (frontend/UI)

# Cursor reads this file automatically on every conversation.

---

## PROJECT IDENTITY

**Product:** Revalon Finance — Floor-aware lending for Polymarket & Kalshi prediction market traders.
**Chain:** Polygon PoS (Amoy testnet → mainnet)
**Stack:** Go Gin · Next.js 16 · PostgreSQL · Redis · Solidity 0.8.x · Privy.io · AWS KMS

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
Ports: Next.js 3000, Go API 8080, Dev Console 3001
Package Manager
pnpm only — never use npm or yarn
pnpm install, pnpm dev, pnpm exec, pnpm dlx
Lock file: pnpm-lock.yaml (never package-lock.json)
Turborepo for build orchestration: turbo.json defines the pipeline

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

## MONOREPO ARCHITECTURE

### Why Docker + pnpm workspaces + monorepo? Yes — this is the right choice.

| Problem                                             | Without this setup                   | With this setup                                          |
| --------------------------------------------------- | ------------------------------------ | -------------------------------------------------------- |
| Shared TypeScript types (Loan, Quote, AtomicAmount) | Copy-pasted, drift guaranteed        | Single `@revalon/types` package, one source of truth     |
| Contract ABIs in frontend                           | Manual copy after every compile      | `@revalon/contracts` exports ABIs automatically on build |
| Cross-platform dev (Mac M1, Windows, Linux CI)      | "Works on my machine"                | `docker compose up` — identical on every machine         |
| Go backend context for AI                           | Separate repo = no cross-referencing | Same repo = AI sees all layers at once                   |
| New dev onboarding                                  | Hours of setup                       | `pnpm install && docker compose up` — done in minutes    |

**pnpm workspaces** manage all JS/TS packages.
**Go** uses its own `go.mod` at `services/api/` — not a pnpm workspace but lives in the same repo.
**Turbo** (optional) caches builds and runs workspaces in parallel.

---

## MONOREPO FOLDER STRUCTURE

```
revalon/                             ← git root
├── CLAUDE.md                        ← this file (Cursor reads automatically)
├── .env.example                     ← env template — commit this, never .env
├── .gitignore
├── docker-compose.yml               ← full local dev stack
├── docker-compose.prod.yml          ← production overrides
├── pnpm-workspace.yaml              ← declares all JS/TS workspaces
├── package.json                     ← root (dev tooling only — turbo, etc.)
├── turbo.json                       ← optional but recommended for CI
│
├── apps/
│   ├── web/                         ← Next.js 16 frontend
│   │   ├── package.json             ← name: "@revalon/web"
│   │   ├── next.config.js
│   │   ├── Dockerfile.dev           ← hot-reload dev image
│   │   ├── Dockerfile               ← multi-stage production image
│   │   └── src/
│   │       ├── app/                 ← App Router pages
│   │       ├── components/
│   │       ├── hooks/               ← wagmi + TanStack Query hooks
│   │       └── lib/                 ← api client, money utils, privy setup
│   │
│   └── contracts/                   ← Hardhat + Foundry smart contracts
│       ├── package.json             ← name: "@revalon/contracts"
│       ├── hardhat.config.ts
│       ├── foundry.toml
│       ├── contracts/               ← all .sol files
│       ├── scripts/                 ← deploy scripts
│       ├── test/                    ← Hardhat + Foundry tests
│       └── deployments/             ← auto-generated JSON per network
│           ├── amoy.json            ← contract addresses + ABIs
│           └── polygon.json
│
├── packages/
│   ├── types/                       ← shared TypeScript types
│   │   ├── package.json             ← name: "@revalon/types"
│   │   └── src/
│   │       ├── money.ts             ← AtomicAmount (string), formatUSDC()
│   │       ├── loan.ts              ← Loan, LoanState, Quote types
│   │       ├── pool.ts              ← LenderPosition, PoolStats types
│   │       ├── portfolio.ts         ← PortfolioSnapshot, FloorBreakdown
│   │       ├── kalshi.ts            ← KalshiPosition, KalshiHealthStatus
│   │       └── index.ts
│   │
│   ├── sdk/                         ← typed API client
│   │   ├── package.json             ← name: "@revalon/sdk"
│   │   └── src/
│   │       ├── client.ts            ← typed fetch wrapper for /api/v1/*
│   │       ├── loans.ts
│   │       ├── pool.ts
│   │       ├── portfolio.ts
│   │       └── kalshi.ts
│   │
│   └── ui/                          ← shared React component library
│       ├── package.json             ← name: "@revalon/ui"
│       └── src/
│           ├── MoneyDisplay.tsx     ← always formats AtomicAmount correctly
│           ├── HealthBar.tsx        ← loan health factor bar
│           ├── StatusBadge.tsx      ← Repaid / Liquidated / Active
│           └── index.ts
│
└── services/
    └── api/                         ← Go Gin backend (NOT a pnpm workspace)
        ├── go.mod                   ← module: github.com/revalon/api
        ├── go.sum
        ├── Makefile                 ← make dev | test | build | migrate
        ├── Dockerfile.dev           ← Go + air hot-reload
        ├── Dockerfile               ← distroless production image
        ├── .air.toml                ← air hot-reload config
        └── cmd/ internal/ pkg/ migrations/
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
  "scripts": {
    "dev": "docker compose up",
    "dev:web": "pnpm --filter @revalon/web dev",
    "build": "pnpm turbo build",
    "test": "pnpm --filter @revalon/contracts test && cd services/api && go test ./...",
    "lint": "pnpm turbo lint",
    "typecheck": "pnpm turbo typecheck",
    "contracts:compile": "pnpm --filter @revalon/contracts compile",
    "contracts:deploy:amoy": "pnpm --filter @revalon/contracts deploy:amoy",
    "contracts:deploy:main": "pnpm --filter @revalon/contracts deploy:mainnet",
    "migrate": "docker compose exec api make migrate",
    "clean": "pnpm turbo clean"
  },
  "devDependencies": {
    "turbo": "^2.0.0"
  },
  "engines": {
    "node": ">=20.0.0",
    "pnpm": ">=9.0.0"
  }
}
```

---

## DOCKER COMPOSE — FULL LOCAL DEV STACK

```yaml
# docker-compose.yml
# Run: docker compose up
# Hot-reload on file changes for every service.
# Works identically on Mac M1/M2/Intel, Windows WSL2, Linux, CI.

version: '3.9'

services:
  # ── PostgreSQL ──────────────────────────────────────────────────
  postgres:
    image: postgres:15-alpine
    container_name: revalon_postgres
    restart: unless-stopped
    environment:
      POSTGRES_DB: revalon_dev
      POSTGRES_USER: revalon
      POSTGRES_PASSWORD: revalon_dev_secret
    ports:
      - '5432:5432'
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U revalon -d revalon_dev']
      interval: 5s
      timeout: 5s
      retries: 5

  # ── Redis ───────────────────────────────────────────────────────
  redis:
    image: redis:7-alpine
    container_name: revalon_redis
    restart: unless-stopped
    ports:
      - '6379:6379'
    volumes:
      - redis_data:/data
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
      interval: 5s
      timeout: 3s
      retries: 5

  # ── Go API (air hot-reload) ─────────────────────────────────────
  api:
    build:
      context: ./services/api
      dockerfile: Dockerfile.dev
    container_name: revalon_api
    restart: unless-stopped
    ports:
      - '8080:8080'
    env_file:
      - .env
    environment:
      - DATABASE_URL=postgres://revalon:revalon_dev_secret@postgres:5432/revalon_dev?sslmode=disable
      - REDIS_URL=redis://redis:6379
      - GO_ENV=development
    volumes:
      - ./services/api:/app
      - go_cache:/root/.cache/go-build
      - go_mod:/go/pkg/mod
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy

  # ── Next.js 16 Frontend ─────────────────────────────────────────
  web:
    build:
      context: .
      dockerfile: apps/web/Dockerfile.dev
    container_name: revalon_web
    restart: unless-stopped
    ports:
      - '3000:3000'
    env_file:
      - .env
    environment:
      - NEXT_PUBLIC_API_URL=http://localhost:8080
      - NEXT_PUBLIC_CHAIN_ID=80002
      - NEXT_PUBLIC_PRIVY_APP_ID=${PRIVY_APP_ID}
      - NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID=${WALLET_CONNECT_PROJECT_ID}
    volumes:
      - ./apps/web:/app/apps/web
      - ./packages:/app/packages
      - web_node_modules:/app/node_modules
      - web_next_cache:/app/apps/web/.next
    depends_on:
      - api

  # ── Local Hardhat Node (local blockchain — no testnet needed) ───
  hardhat:
    build:
      context: .
      dockerfile: apps/contracts/Dockerfile.dev
    container_name: revalon_hardhat
    restart: unless-stopped
    ports:
      - '8545:8545'
    volumes:
      - ./apps/contracts:/app/apps/contracts
      - ./packages:/app/packages
      - contracts_node_modules:/app/node_modules
    command: pnpm --filter @revalon/contracts hardhat node

volumes:
  postgres_data:
  redis_data:
  go_cache:
  go_mod:
  web_node_modules:
  web_next_cache:
  contracts_node_modules:
```

---

## DOCKERFILES

### services/api/Dockerfile.dev — Go with air hot-reload

```dockerfile
FROM golang:1.22-alpine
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
FROM golang:1.22-alpine AS builder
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

```dockerfile
FROM node:20-alpine
RUN corepack enable && corepack prepare pnpm@latest --activate
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/types/package.json ./packages/types/
COPY packages/sdk/package.json ./packages/sdk/
COPY packages/ui/package.json ./packages/ui/
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
EXPOSE 3000
CMD ["pnpm", "--filter", "@revalon/web", "dev"]
```

### apps/web/Dockerfile — Production (multi-stage, standalone output)

```dockerfile
FROM node:20-alpine AS deps
RUN corepack enable && corepack prepare pnpm@latest --activate
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/ ./packages/
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile

FROM node:20-alpine AS builder
RUN corepack enable && corepack prepare pnpm@latest --activate
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm --filter @revalon/types build
RUN pnpm --filter @revalon/sdk build
RUN pnpm --filter @revalon/ui build
RUN pnpm --filter @revalon/web build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./.next/static
COPY --from=builder /app/apps/web/public ./public
USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
```

---

## CROSS-PLATFORM SETUP

### Install once per machine

| Tool           | Mac                                            | Windows (WSL2)                  | Linux                   |
| -------------- | ---------------------------------------------- | ------------------------------- | ----------------------- |
| Docker Desktop | `brew install --cask docker`                   | docker.com/desktop              | `apt install docker.io` |
| Node.js 24     | `brew install node@24`                         | `nvm install 24` in WSL2        | `nvm install 24`        |
| pnpm           | `corepack enable`                              | `corepack enable`               | `corepack enable`       |
| Go 1.22        | `brew install go`                              | `apt install golang-go` in WSL2 | `apt install golang-go` |
| Foundry        | `curl -L https://foundry.paradigm.xyz \| bash` | In WSL2 terminal                | same                    |

### First-time setup (any machine)

```bash
git clone https://github.com/revalon/revalon && cd revalon
cp .env.example .env          # fill in Alchemy, Privy, KMS values
pnpm install                  # installs all workspaces at once
docker compose up             # brings up entire dev stack

# Services:
# Frontend:  http://localhost:3000
# Go API:    http://localhost:8080
# Postgres:  localhost:5432
# Redis:     localhost:6379
# Hardhat:   http://localhost:8545
```

### Daily commands

```bash
docker compose up                              # start everything
docker compose up postgres redis api           # start specific services
docker compose logs -f api                     # tail Go API logs
docker compose exec api make migrate           # run DB migrations
docker compose up --build api                  # rebuild after Dockerfile change

pnpm --filter @revalon/contracts test          # Hardhat tests
pnpm --filter @revalon/contracts forge test --fuzz-runs 10000  # Foundry fuzz
pnpm contracts:deploy:amoy                     # deploy to Polygon Amoy
pnpm typecheck                                 # typecheck all workspaces
cd services/api && go test ./...               # Go unit tests
```

### .env.example (commit this — never commit .env)

```bash
# Chain
CHAIN_ID=80002
RPC_URL_PRIMARY=https://polygon-amoy.g.alchemy.com/v2/YOUR_KEY
RPC_URL_FALLBACK=https://YOUR_ENDPOINT.quiknode.pro/

# Contracts (fill after deployment)
CTF_CONTRACT_ADDRESS=
VAULT_CONTRACT_ADDRESS=
LOAN_MANAGER_ADDRESS=
LIQUIDATION_EXECUTOR_ADDRESS=
LENDING_POOL_ADDRESS=
POLICY_REGISTRY_ADDRESS=
SETTLEMENT_ASSET_ADDRESS=

# AWS KMS (use a dev KMS key locally — never use the production key)
KMS_KEY_ID=
KMS_REGION=us-east-1

# Privy
PRIVY_APP_ID=
PRIVY_APP_SECRET=

# Kalshi
KALSHI_BASE_URL=https://demo.kalshi.co
KALSHI_KEY_KMS_ID=

# OZ Defender
OZ_DEFENDER_API_KEY=

# Protocol
PROTOCOL_TREASURY_ADDRESS=
WALLET_CONNECT_PROJECT_ID=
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
- For faster builds: add `platform: linux/arm64` to docker-compose.yml services (all images have native ARM variants).
- Foundry detects ARM and downloads the correct binary automatically.

## LINUX / CI (GitHub Actions) NOTES

```yaml
# .github/workflows/test.yml — minimal CI setup
- run: docker compose up -d postgres redis
- run: pnpm install --frozen-lockfile
- run: pnpm --filter @revalon/types build
- run: pnpm --filter @revalon/contracts test
- run: cd services/api && go test ./...
```

---

## TURBO CONFIG (optional — add for CI speed)

```json
// turbo.json at repo root
{
  "$schema": "https://turbo.build/schema.json",
  "pipeline": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": [".next/**", "dist/**", "!.next/cache/**"]
    },
    "typecheck": { "dependsOn": ["^build"] },
    "lint": {},
    "test": { "dependsOn": ["build"], "cache": false },
    "dev": { "cache": false, "persistent": true }
  }
}
```

Use `pnpm turbo build` — Turbo caches unchanged packages and only rebuilds what changed.

---

## SHARED TYPES PATTERN

Every type that crosses the API boundary lives in `@revalon/types`. Never duplicate.

```typescript
// packages/types/src/money.ts
// Money is ALWAYS a string of atomic units (6 decimals).
// Matches Go decimal.Decimal. Never use number or float.
export type AtomicAmount = string; // "85000000" = 85.000000 USDC

export function formatUSDC(atomic: AtomicAmount): string {
  const n = BigInt(atomic);
  return `${n / 1_000_000n}.${(n % 1_000_000n).toString().padStart(6, '0')}`;
}

// packages/types/src/loan.ts
export type LoanState = 'active' | 'closed_repaid' | 'liquidation_planned' | 'closed_liquidated';
export interface Loan {
  loanId: string;
  borrowerAddress: string;
  state: LoanState;
  principalAtomic: AtomicAmount;
  outstandingDebtAtomic: AtomicAmount;
  maturityTs: number;
}
```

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
import { getPortfolio } from '@revalon/sdk';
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
Project: Revalon Finance — prediction market lending on Polygon PoS
Monorepo: pnpm workspaces. Packages: @revalon/web, @revalon/contracts, @revalon/types, @revalon/sdk, @revalon/ui. Go backend at services/api.
Money rule: ALL amounts are BIGINT atomic units (6 decimals). decimal.Decimal in Go. AtomicAmount (string) in TypeScript. NEVER float64 or JS number.
Auth: Privy.io JWT. Every protected route calls privy.VerifyToken(token).
Signing: Policy signer in AWS KMS. Never raw private key in code.
DB: Hand-written pgx SQL. No ORM. $1 parameterised queries only.
Imports: always @revalon/* — never relative imports across workspaces.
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
Packages: cmd/{api,reconciler,keeper} internal/{underwriting,portfolio,quotes,loans,
          liquidation,lendingpool,kalshi,middleware,db,contracts} pkg/{money,ethutil}

Key libraries:
  github.com/shopspring/decimal     — ALL money math
  github.com/ethereum/go-ethereum   — chain reads, ABI bindings (abigen)
  github.com/jackc/pgx/v5           — postgres, $1 params
  github.com/hibiken/asynq          — job queue (Redis)
  go.uber.org/zap                   — structured JSON logging
  github.com/gin-gonic/gin          — HTTP router
  github.com/aws/aws-sdk-go-v2/service/kms — policy signer

Quote signing flow:
  Quote struct → abi.encode → keccak256 → kms.Sign(keyId, digest) → (r,s,v)
  Raw private key NEVER in application memory.
```

---

## FRONTEND CONTEXT (for Gemini)

```
Monorepo path: apps/web/src/
Framework: Next.js 16 App Router
Shared: @revalon/types (money), @revalon/sdk (API client), @revalon/ui (components)
Style: Tailwind. Dark bg (#0a0a0a). Monospace numbers. Hot-pink CTAs (#F43F5E).
Wallet: Privy.io + Wagmi v2 + viem
State: TanStack Query. useQuery for reads. useMutation for writes.
Money: ALWAYS AtomicAmount (string) from @revalon/types. Use formatUSDC() to display. NEVER JS number.
Server Actions: next-safe-action + Zod for loan/deposit submit flows.
Chain: Polygon Amoy (80002) testnet → Polygon mainnet (137).
API: proxied via Next.js rewrites → /api/v1/* → Go API at 8080. Never call Go directly from client.

Routes: / /portfolio /borrow /loans /loans/:id /earn /earn/positions /kalshi /admin
```

---

## KALSHI CONTEXT

```
NOT a blockchain. CFTC-regulated exchange. No ERC-1155. No on-chain custody possible.
Integration: API attestation + 20% on-chain USDC security deposit in RelayVault.
Sandbox: https://demo.kalshi.co (testnet)
Production: https://api.kalshi.com (set via KALSHI_BASE_URL)
API keys: AES-256 + KMS envelope encryption. Read-only scope only.
Health monitor: Go goroutine, 60-second poll. Margin call if position drops >10%.
LTV: floor 70% (vs 85% Polymarket), risk 15% (vs 25%). Fee premium +0.5%.
```

---

## WHAT NOT TO DO

- **DO NOT** use float64 or JS number for money. Ever.
- **DO NOT** write SQL with string concatenation. Ever.
- **DO NOT** store private keys in env vars, .env files, or code.
- **DO NOT** call external contracts before updating state (CEI violation).
- **DO NOT** add ORM (GORM, ent, etc.). Hand-written pgx only.
- **DO NOT** omit ReentrancyGuard on any external-calling Solidity function.
- **DO NOT** use Opus for boilerplate — use Sonnet/Haiku.
- **DO NOT** use `any` in TypeScript for money or chain data.
- **DO NOT** call Alchemy from the frontend — backend proxies all RPC.
- **DO NOT** UPDATE or DELETE from `audit_events`. INSERT only.
- **DO NOT** install packages at repo root. Install in the correct workspace.
- **DO NOT** use relative imports across workspace boundaries. Always `@revalon/*`.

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
Side effects: [none | audit event | asynq job]
```

### New shared type

```
Workspace: packages/types/src/[file].ts
Type name: [Name]
Fields: [list — money fields use AtomicAmount (string)]
Consumed by: [web | sdk | ui | all]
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

---

_Drop this file at the repo root. Cursor reads it automatically on every conversation._
_Last updated: April 2026_
