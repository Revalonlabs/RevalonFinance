.PHONY: dev build api reconciler keeper test fmt vet tidy migrate ensure-air

GO ?= go
BIN ?= ./bin

dev: ensure-air
	air -c .air.toml

build: api reconciler keeper

api:
	CGO_ENABLED=0 $(GO) build -ldflags="-w -s" -o $(BIN)/api ./cmd/api

reconciler:
	CGO_ENABLED=0 $(GO) build -ldflags="-w -s" -o $(BIN)/reconciler ./cmd/reconciler

keeper:
	CGO_ENABLED=0 $(GO) build -ldflags="-w -s" -o $(BIN)/keeper ./cmd/keeper

test:
	$(GO) test ./... -race -count=1

fmt:
	$(GO) fmt ./...

vet:
	$(GO) vet ./...

tidy:
	$(GO) mod tidy

migrate:
	@$(GO) run ./cmd/api -migrate || $(GO) run ./cmd/api &
	@sleep 2 && pkill -f "go run" || true

ensure-air:
	@command -v air >/dev/null 2>&1 || $(GO) install github.com/air-verse/air@latest
