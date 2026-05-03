# Apps Workspace

This folder contains runnable applications:

- `web` — Next.js frontend for portfolio, borrow, loans, earn, kalshi, admin.
- `contracts` — Hardhat/Foundry Solidity project and deployment scripts.

## Local commands

```bash
pnpm --filter @revalon/web dev
pnpm --filter @revalon/contracts compile
pnpm --filter @revalon/contracts test
```

## Notes

- Keep cross-workspace imports as `@revalon/*`.
- Treat all money values as atomic strings (6-decimal units).
