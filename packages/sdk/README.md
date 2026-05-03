# `@revalon/sdk`

Typed fetch client for `/api/v1/*`.

## Highlights

- Centralized HTTP request handling and typed errors.
- Optional bearer-token injection via `getAccessToken`.
- Used by web hooks (`apps/web/src/hooks/*`).

## Development

```bash
pnpm --filter @revalon/sdk typecheck
```
