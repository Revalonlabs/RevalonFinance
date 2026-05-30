# DevSecOps & Private Beta — Implementation Checklist

This repo implements the automated portions of the [DevSecOps Private Beta Security Plan](https://revalon.finance). Items marked **manual** must be completed in GitHub, AWS, Railway/Vercel, or hardware before inviting external users.

## Automated in CI (`.github/workflows/security.yml`)

| Gate                                 | Status |
| ------------------------------------ | ------ |
| TruffleHog verified secret scan      | ✅     |
| `pnpm audit` high+                   | ✅     |
| `govulncheck` (Go)                   | ✅     |
| Slither `--fail-high` on contracts   | ✅     |
| `NEXT_PUBLIC_*` secret-name audit    | ✅     |
| Dependabot (npm, Go, Actions)        | ✅     |
| GitHub Actions pinned to commit SHAs | ✅     |

## Implemented in application code

| Layer          | What                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------- |
| **Contracts**  | `betaAllowlist`, `allowlistRequired`, `BETA_OPS_ROLE`, `openLoan` allowlist guard                        |
| **API**        | CORS allowlist, security headers, 64KB body limit, sanitized 500s, admin wallet allowlist                |
| **RPC**        | Server-side JSON-RPC proxy (`/api/v1/rpc`): method allowlist, per-IP rate limit, key never on client     |
| **RPC**        | Server-side JSON-RPC proxy (`/api/v1/rpc`): method allowlist, per-IP rate limit, key never on client     |
| **Invites**    | `009_invites.sql`, `POST /invites/redeem`, `POST /admin/invites`, on-chain `addToAllowlist` via deployer |
| **Frontend**   | CSP + security headers, `/beta` invite page, `BetaGate` client guard                                     |
| **Monitoring** | Vault vs DB drift (5m), rate-limit probe webhook, structured logs                                        |

## Manual — you must do before external beta

### Repository & supply chain (**manual**)

- [ ] Enable branch protection on `main`: 1 PR review, required CI, no force-push
- [ ] Require signed commits for all team members
- [ ] Enable GitHub 2FA with **hardware key** (YubiKey) for every contributor

### Infrastructure & secrets (**manual**)

- [ ] Move production secrets to Doppler (or equivalent); inject at runtime only
- [ ] Rotate every dev-era key (Alchemy, Privy, JWT, `INVITE_SIGNING_KEY`) before beta
- [ ] Confirm Postgres is **not** publicly reachable
- [ ] Set `ALLOWED_ORIGINS` to production domains only (no `localhost` in prod)
- [ ] Railway/Vercel: disable public preview URLs; require deploy approval for production
- [ ] DNS registrar: 2FA + hardware key

### Smart contracts (**manual**)

- [ ] Redeploy `RelayPolicyRegistry` with beta allowlist (constructor now takes `betaOps` address)
- [ ] Confirm deployer holds `BETA_OPS_ROLE` (default from deploy script); `DEPLOYER_PRIVATE_KEY` drives invite redeem + allowlist
- [ ] Run `forge test --fuzz-runs 1000000` locally before launch
- [ ] Verify all contracts on Polygonscan
- [ ] Gnosis Safe 3-of-5 on hardware wallets; practice emergency pause under 10 minutes

### Operational security (**manual**)

- [ ] YubiKey on GitHub, AWS, Privy, Cloudflare, email
- [ ] Dedicated signing machine for multisig (not your daily laptop)
- [ ] Team security briefing + written acknowledgment
- [ ] Signal group for incidents (not Telegram)

### Monitoring (**manual**)

- [ ] Configure `SECURITY_WEBHOOK_URL` → Slack/Signal bridge
- [ ] Sentry DSN for API + web (`SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`)
- [ ] Tenderly alerts for `pause()`, vault balance, admin txs
- [ ] AWS KMS CloudTrail alert on unexpected `kms:Sign` callers

## Rollout order (from plan)

1. **Week 1–2**: Pass all CI security gates; rotate secrets; redeploy contracts with allowlist.
2. **Week 3**: Internal beta — allowlist only founder wallets; global cap $500.
3. **Week 4**: 5 trusted users via email invite codes (not Discord DMs).
4. **Week 5–6**: Batch invites; global cap $10k; per-borrower cap $500.

## Emergency transactions (pre-build in Gnosis Safe)

- `PolicyRegistry.setSystemMode(1)` — QUOTE_PAUSE
- `PolicyRegistry.setSystemMode(2)` — BORROW_PAUSE
- `PolicyRegistry.setGlobalCap(0)` — stop new exposure
- `RelayVault.pause()` — freeze vault
