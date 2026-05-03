# Services Workspace

Backend services and daemons.

- `api` — Go Gin API, reconciliation wiring, underwriting, drift monitor, Predexy sync.

Run from `services/api`:

```bash
go test ./...
go vet ./...
```
