# Revalon Finance — Mainnet Flip Checklist

This is the gate that must clear before flipping `CHAIN_ID` from `80002` (Amoy testnet) to `137` (Polygon PoS mainnet). Most items are gated on real-money risk, so do NOT cut corners.

## 0. Audit + multisig (must-have)

- [ ] **Smart contract audit** complete with all critical/high findings closed.
  - Targets: `RelayLoanManager`, `RelayVault`, `RelayPolicyRegistry`, `RelayLiquidationExecutor`, `RelayLendingPool`.
  - Suggested firms: Trail of Bits, Spearbit, Code4rena.
- [ ] **3-of-5 Gnosis Safe** deployed for the policy signer + role admin.
- [ ] **48h timelock** wired on `RelayPolicyRegistry.setPolicySigner` and `setLtv*` mutators.
- [ ] **Bug bounty** posted on Immunefi (or equivalent) with at least $50k cap.

## 1. Replace mocks with production contracts

- [ ] Swap `MockCTF` for the real Polymarket Conditional Tokens at `0x4D97DCd97eC945f40cF65F87097ACe5EA0476045`.
- [ ] Swap `MockPUSD` for production USDC at `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359` (Polygon Native USDC) — note this also changes the lending-pool settlement asset.
- [ ] Swap `MockUSDC` for the same Native USDC (Kalshi security deposit reuses the canonical USDC).
- [ ] Wire the real UMA optimistic oracle so `IConditionalTokens.payoutDenominator` / `payoutNumerators` return live resolution data — the liquidation planner branches on this to choose merge-only vs redeem paths.
- [ ] **Disable the in-house faucet** — set `DEPLOYER_PRIVATE_KEY=""` so the API auto-skips faucet wiring (router serves a friendly 404).

## 2. Re-deploy + verify

- [ ] Run `pnpm --filter @revalon/contracts deploy:polygon` (script flag will be added — currently only `deploy:amoy` exists).
- [ ] `pnpm --filter @revalon/contracts run verify` — Polygonscan source verification for every contract.
- [ ] Update `.env` mainnet block: `CHAIN_ID=137`, `RPC_URL_PRIMARY=…polygon-mainnet…`, all `*_CONTRACT_ADDRESS` fields.
- [ ] Update `apps/contracts/deployments/polygon.json` with the new addresses (deploy script writes this automatically).
- [ ] Update `NEXT_PUBLIC_CHAIN_ID=137` so the frontend defaults to Polygon mainnet.

## 3. KMS + signer hardening

- [ ] Move `POLICY_SIGNER_PRIVATE_KEY` from `.env` to AWS KMS — set `KMS_KEY_ID` instead.
- [ ] Verify `signer.NewKMSKey()` is used in `cmd/api/main.go::buildSigner()` (already in code, just env-flip).
- [ ] Rotate the dev-only key out of `.env` and revoke any GitHub access tied to it.

## 4. Frontend hardening

- [ ] Change Privy `defaultChain` to `polygon` (already gated by `DEFAULT_CHAIN_ID === 137` check in `providers.tsx`).
- [ ] Replace the "Amoy testnet" badge in `Shell.tsx` with a network indicator that reflects the real chain.
- [ ] Remove the `/faucet` route from the navbar (keep the route file but route it to a 404 / "mainnet has no faucet" page).
- [ ] Update `apps/web/src/app/sitemap.ts` to drop `/faucet` (or keep it but mark it gone).
- [ ] Set `metadataBase` and canonical URLs to the production domain.

## 5. Backend hardening

- [ ] `OZ_DEFENDER_API_KEY` configured with a production Defender Relayer that has signing keys for `RelayLiquidationExecutor`. Grant it `EXECUTOR_ROLE` on `RelayVault` and the executor.
- [ ] Drift monitor connected to the production Predexy feed (or alternative — set `PREDEXY_BASE_URL` accordingly).
- [ ] Database connection points at production Neon (with branching backups + PITR enabled).
- [ ] `ALLOWED_ORIGINS` whitelisted to production frontends only.

### Liquidation keeper (`cmd/keeper`)

- [ ] Provision a dedicated hot wallet for the keeper and grant it `LM_KEEPER_ROLE` on `RelayLoanManager` (the only role required to call `markOverdue` / `triggerLiquidation`).
- [ ] Move the keeper key behind AWS KMS or OZ Defender — never `KEEPER_PRIVATE_KEY=` in plaintext on a mainnet host.
- [ ] Set `PROTOCOL_TREASURY_ADDRESS` to the audited treasury Safe so ops fees + residual % land in a multisig.
- [ ] Validate `system_config.grace_period_seconds` (default 172 800 = 48 h), `ops_flat_fee_atomic`, and `ops_residual_pct_bps` against the latest risk-team sign-off before going live.
- [ ] Wire the `keeper_jobs` retry monitor into PagerDuty — repeated `failed` rows mean the keeper's nonce / gas / role wiring is broken.

### Bad-debt monitoring

- [ ] Alert on every `BadDebtAbsorbed` event the reconciler writes (audit_events `liquidation_bad_debt`). Even a single bad-debt close warrants treasury review.
- [ ] Dashboard the `reserve_fund_atomic` balance on `RelayLendingPool` and the cumulative `lender_haircut_atomic` from `bad_debt_ledger` daily.
- [ ] Run a quarterly tabletop: simulate a worst-case liquidation cascade against the production indexer and verify reserve + haircut math matches the contract.

## 6. Operational + observability

- [ ] Datadog (or equivalent) APM agent on `services/api` and Vercel build.
- [ ] PagerDuty (or equivalent) escalation on:
  - Drift alerts (drift_alert audit events)
  - Liquidation failures
  - Faucet 5xx (should be zero on mainnet, but monitor in case route gets re-enabled)
  - Reconciler stalls (>5 min behind chain head)
- [ ] Backup the `audit_events`, `loans`, and `lender_positions` tables hourly.

## 7. Closed-beta invite codes (Phase 3)

- [ ] Implement `/api/v1/invite/redeem` endpoint with Redis-backed allowlist.
- [ ] Add invite-code modal to `/borrow` and `/earn` pages.
- [ ] Set borrower limit lower (e.g. $10k principal cap) for first 100 users.

## 8. Communications

- [ ] Twitter / Telegram / Discord launch posts ready and scheduled.
- [ ] Polygonscan tags + verified contracts before public announce.
- [ ] Status page (`status.revalonfinance.com` or similar) hooked to Datadog.

## 9. Final go / no-go

Sign-offs required before flipping:

- [ ] Eng lead — all audit findings resolved
- [ ] Risk lead — LTV / fee parameters approved by treasurer
- [ ] Compliance — Kalshi integration disclosure reviewed
- [ ] Founders — go-live decision logged in audit_events with type `mainnet_flip`
