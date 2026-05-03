# Contracts App (`@revalon/contracts`)

Solidity contracts and deployment scripts for the Revalon protocol.

## Tooling

- Hardhat for compile/test/deploy scripting.
- Foundry for fuzz/invariant workflows.

## Run

```bash
pnpm --filter @revalon/contracts compile
pnpm --filter @revalon/contracts test
pnpm --filter @revalon/contracts test:foundry
pnpm --filter @revalon/contracts deploy:amoy
```

## Safety requirements

- Reentrancy guards on external-calling flows.
- CEI pattern (checks-effects-interactions).
- No float math for value logic; use integer basis points / atomic units.
