# Services Workspace

Backend services and daemons.

| Service    | Path                          | Notes                                                                                                            |
| ---------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| API        | `services/api/cmd/api`        | Go Gin HTTP server. Runs SQL migrations on boot. Embeds the reconciler                                           |
| Reconciler | `services/api/cmd/reconciler` | Standalone chain-event indexer for ops + scale                                                                   |
| Keeper     | `services/api/cmd/keeper`     | `MaturityChecker` — calls `markOverdue` / `triggerLiquidation` on the LoanManager. Requires `KEEPER_PRIVATE_KEY` |

Run from `services/api`:

```bash
go test ./...
go vet ./...
go run ./cmd/api
go run ./cmd/keeper          # needs KEEPER_PRIVATE_KEY
```

See `services/api/README.md` for the full module map, migration list, env
vars and test coverage.
