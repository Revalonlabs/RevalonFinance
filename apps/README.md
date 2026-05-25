# Apps Workspace

This folder contains runnable applications:

| App                        | Purpose                                                                                |
| -------------------------- | -------------------------------------------------------------------------------------- |
| [`web`](./web)             | Next.js 16 App Router frontend — portfolio, borrow, loans, earn, kalshi, faucet, admin |
| [`contracts`](./contracts) | Hardhat + Foundry Solidity project and idempotent deployment scripts                   |

## Local commands

```bash
pnpm --filter @revalon/web dev
pnpm --filter @revalon/contracts compile
pnpm --filter @revalon/contracts test           # 32 Hardhat tests
pnpm --filter @revalon/contracts deploy:amoy
```

## Conventions

- Cross-workspace imports use `@revalon/*` — never relative paths.
- All money values are `AtomicAmount` (string, 6-decimal atomic units).
- Contracts must keep `ReentrancyGuard` and CEI on every external call.
- Frontend never talks to Alchemy directly — the Go API proxies all RPC.
