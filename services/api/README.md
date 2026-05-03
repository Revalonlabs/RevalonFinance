# API Service

Go backend for Revalon (`github.com/revalon/api`).

## Core modules

- `internal/httpapi` — route registration and request handling.
- `internal/underwriting` — floor/risk decomposition + dynamic LTV engine.
- `internal/drift` — resolution probability drift monitor and alerting.
- `internal/marketsync` — Predexy feed ingestion into `market_features_cache`.
- `internal/reconciler` — chain event sync.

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

## Data + migrations

- SQL migrations in `migrations/`.
- Applied automatically at API startup (`schema_migrations` table).
- `002_dynamic_ltv.sql` adds dynamic LTV + drift monitor tables.

## Auth model

- JWT verification via Privy JWKS in `internal/middleware/auth.go`.
- Protected routes require `Authorization: Bearer <token>`.
