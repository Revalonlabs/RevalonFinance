# Contracts App (`@revalon/contracts`)

Solidity 0.8.27 (Cancun + viaIR) contracts and deployment scripts for the
Revalon protocol. Hardhat handles compile / test / deploy; Foundry covers
fuzz + invariants.

## Contract suite

| Contract                   | Purpose                                                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RelayPolicyRegistry`      | Governance config (policy signer, LTV bps, caps, `gracePeriod`, treasury). 48-h timelock + 3-of-5 multisig on mainnet                                                         |
| `RelayVault`               | Holds CTF positions + USDC. Access-controlled via `EXECUTOR_ROLE`; exposes `executeMergeFromVault` / `executeRedeemFromVault` so the executor never needs direct CTF approval |
| `RelayLendingPool`         | USDC deposits, rlUSDC token, `accrueYield`, `absorbBadDebt`. Yield/fee split 60 / 30 / 10 (lender / reserve / treasury)                                                       |
| `RelayLoanManager`         | 7-guard quote verification, `openLoan`, `repayFullAndClose`, `markOverdue`, `triggerLiquidation`, `closeLiquidated`. Owns the loan state machine + grace window               |
| `RelayLiquidationExecutor` | Orchestrates liquidation: `openPlan` → `executeMerge` / `executeRedeem` / `executeResidualSale` → `finalize`. Defers settlement to `LoanManager.closeLiquidated`              |

### Mocks (testnet only)

| Mock       | Purpose                                                                                                                                                                                                          |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MockPUSD` | Polymarket-style pUSD with a public faucet + a `minters` allowlist so `MockCTF` can mint its own backing collateral                                                                                              |
| `MockUSDC` | Kalshi 20 % security-deposit token (public 1-hour cooldown faucet)                                                                                                                                               |
| `MockCTF`  | Gnosis-CTF-shaped binary YES/NO conditional tokens. `payoutDenominator` returns 0 until `reportPayouts()` is called → matches UMA's pre-resolution behaviour exactly so the liquidation planner can branch on it |

## Loan state machine

```
pending ─► active ─┬─► closed_repaid                        (repayFullAndClose)
                   │
                   └─► overdue ─┬─► closed_repaid           (still allowed in grace)
                                │
                                └─► liquidation_pending ─┬─► closed_liquidated
                                                         └─► closed_bad_debt
```

State transitions are emitted as events so the reconciler can mirror them
into the DB:

- `LoanOpened`
- `LoanRepaid`
- `LoanOverdue` (markOverdue)
- `LiquidationTriggered` (triggerLiquidation)
- `LoanClosedByLiquidation` (closeLiquidated)
- Executor: `PlanOpened`, `StepExecuted`, `PlanFinalized`
- Lending pool: `Deposited`, `Withdrawn`, `YieldAccrued`, `BadDebtAbsorbed`

## Fee waterfall (spec §7)

Applied inside `closeLiquidated`:

1. **Ops flat fee** (`opsFlatFeeAtomic`, default 0.50 USDC) → `treasury`
2. **Residual % fee** (`opsResidualPctBps`, default 250 bps of residual sale
   proceeds) → `treasury`
3. **Outstanding debt** → `lendingPool.repay(...)`
4. **Surplus** → borrower (if recovery exceeded debt + fees)
5. **Shortfall** → `lendingPool.absorbBadDebt(...)` which draws first from
   the reserve fund and only haircuts lender NAV when the reserve is empty.
   Emits `BadDebtAbsorbed` with `(shortfall, fromReserve, lenderHaircut)`.

## Tooling

```bash
pnpm --filter @revalon/contracts compile
pnpm --filter @revalon/contracts test            # Hardhat — 32 tests
pnpm --filter @revalon/contracts forge:test      # Foundry fuzz
pnpm --filter @revalon/contracts deploy:amoy
pnpm --filter @revalon/contracts export:abis     # sync ABIs into apps/web + services/api
```

The deploy script is idempotent: it reads
`apps/contracts/deployments/<network>.json`, re-uses any contract already
present, and:

1. Deploys `MockPUSD` + `MockUSDC` + `MockCTF`.
2. Deploys `RelayPolicyRegistry` (with treasury + grace-period args).
3. Deploys `RelayVault`, `RelayLendingPool`.
4. Deploys `RelayLoanManager` (with `treasury` + initial `gracePeriod`).
5. Deploys `RelayLiquidationExecutor` (with `operator` + `keeper` addresses).
6. Wires `LM_EXECUTOR_ROLE`, `LM_KEEPER_ROLE`, `EXECUTOR_ROLE` (on vault),
   `LIQUIDITY_ROLE`, `POLICY_ADMIN_ROLE`.
7. Sets the policy signer to `POLICY_SIGNER_ADDRESS`.
8. Adds `MockCTF` as a minter on `MockPUSD` (so `mintTestPositions` works).
9. Seeds the lending pool with 5,000 tpUSD (testnet only).
10. Patches the root `.env` so the API + frontend pick the addresses up.

## Tests

| File                            | What it covers                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `test/full-flow.test.ts`        | Deposit → quote → openLoan → maturity → repayFullAndClose, with fee distribution checks                     |
| `test/liquidation-flow.test.ts` | Grace-period repay, merge-only liquidation, redeem after UMA resolution, residual sale, bad-debt absorption |
| `test/mock-pusd.test.ts`        | Public faucet cooldown, `mintByAllowed`, owner-only `setMinter`                                             |
| `test/mock-usdc.test.ts`        | Same coverage for the Kalshi-deposit asset                                                                  |
| `test/mock-ctf-faucet.test.ts`  | `mintTestPositions`, `reportPayouts`, `payoutDenominator` pre/post resolve                                  |

## Safety requirements

- `ReentrancyGuard` on every external-calling function.
- CEI pattern — state mutated before any external call.
- `consumedQuoteHash[hash]` + `consumedNonce[addr][nonce]` for replay safety.
- LTV is taken from a signed off-chain snapshot, never read from chain at
  borrow time (flash-loan resistance).
- `perBorrowerCap` and `globalCap` enforced on-chain in `LoanManager`.
- Money math uses integer atomic units / basis points only — no `uint*` ↔
  `int*` casts that lose precision.

## Mainnet swap

When promoting to Polygon mainnet:

- Replace `MockPUSD` → Polymarket pUSD (or native USDC, depending on launch
  pair).
- Replace `MockUSDC` → native USDC at
  `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359`.
- Replace `MockCTF` → Polymarket Conditional Tokens at
  `0x4D97DCd97eC945f40cF65F87097ACe5EA0476045`.
- Wire the real UMA optimistic oracle to drive
  `IConditionalTokens.payoutNumerators`/`payoutDenominator`.

See `docs/MAINNET_FLIP_CHECKLIST.md` for the full gate.
