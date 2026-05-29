# Admin Operations

How to run the Revalon admin console: access control, the frictionless invite
system, and the bad-debt / liquidation harness. Everything here lives under
`/admin` in the web app and `/api/v1/admin/*` in the Go API.

---

## 1. Admin access control

There are **two independent layers**, and both must allow you in:

| Layer           | Where                                       | Env var                              | Effect                                                                      |
| --------------- | ------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------- |
| Web route guard | `apps/web/src/app/admin/page.tsx`           | `NEXT_PUBLIC_ADMIN_WALLET_ADDRESSES` | Hides the console UI from non-admin wallets                                 |
| API allowlist   | `services/api/internal/middleware/admin.go` | `ADMIN_WALLET_ADDRESSES`             | Returns `403 forbidden` on every `/admin/*` request from a non-admin wallet |

The API layer is the real security boundary — the web guard is UX only. Keep the
two env vars in sync (comma-separated, lowercase `0x…`).

```bash
# services/api (.env)
ADMIN_WALLET_ADDRESSES=0x69b54db3f0e80ece0a73ca253da47a550054c497

# apps/web (.env / NEXT_PUBLIC_*)
NEXT_PUBLIC_ADMIN_WALLET_ADDRESSES=0x69b54db3f0e80ece0a73ca253da47a550054c497
```

### How authorisation actually works (and the #1 gotcha)

Authorisation accepts **any wallet linked to your Privy user** that is on the
allowlist — embedded **or** external (MetaMask, Backpack, Rabby, …). Two layers
resolve this server-side:

1. **Fast path** — `extractWalletAddresses` reads the `wallet` / `linked_accounts`
   claims directly from the access token.
2. **Authoritative fallback** — if the claim wallets miss, `PrivyDirectory`
   calls the Privy server API (`GET /api/v1/users/{did}` with `PRIVY_APP_SECRET`)
   and re-checks against the user's **full** linked-wallet set. Results are
   cached for 5 minutes.

So you can sign in with email/Google (embedded wallet) **or** with MetaMask, and
as long as the admin wallet is **linked to that Privy account**, you're in. The
frontend guard mirrors this — it matches the allowlist against every connected
Privy wallet (`useWalletAddresses`), not just the primary one.

> Requirement: the fallback needs `PRIVY_APP_SECRET` set on the API. Without it,
> only wallets present in the token claim are accepted.

**Still getting 403?**

- Make sure the admin wallet is actually **linked to your Privy account** — log
  in with it once, or use _Link wallet_ in the account menu. A wallet merely
  connected in MetaMask but never linked to Privy won't be attributed to your
  user.
- Or **promote your current wallet**: add its address to both env vars above.

Outside production the 403 body lists the wallets the server saw vs. the
expected admin wallet(s), so any mismatch is obvious.

Outside production the 403 response body spells out the mismatch, e.g.:

```json
{
  "error": {
    "code": "forbidden",
    "message": "not authorised — your Privy session wallet (0x0a19…) is not an admin wallet (0x69b5…). Sign in with / link the admin wallet."
  }
}
```

The denial is also logged server-side (`admin access denied`) with the
authenticated vs. expected wallets.

---

## 2. Frictionless invites

The invite system lets you generate and distribute access codes without leaving
the admin console. Email delivery (Resend) is **optional** — code generation
never blocks on it.

Component: `apps/web/src/components/admin/InviteManager.tsx`
Service: `services/api/internal/invites/`

### Generate a single code

`POST /api/v1/admin/invites` with an optional `email`. Returns the code plus a
one-tap redeem link (`<APP_BASE_URL>/beta?code=<CODE>`). If `email` is provided
and Resend is configured, it's sent best-effort; `emailed` / `emailError` on the
response tell you what happened. The UI auto-copies the code.

### Bulk codes

`POST /api/v1/admin/invites/bulk` with `{ "count": N }` (max 50) mints N
code-only invites in one shot — handy for events or DM campaigns.

### Re-email an existing code

`POST /api/v1/admin/invites/:code/resend` with `{ "email": "…" }`.

### Email configuration (Resend)

```bash
RESEND_API_KEY=re_xxx
RESEND_FROM_EMAIL=Revalon Finance <invites@revalon.finance>   # domain must be verified in Resend
APP_BASE_URL=https://app.revalon.finance                       # used for redeem links
INVITE_CODE_TTL_HOURS=336                                       # optional, default 14 days
```

If `RESEND_API_KEY` is unset, the admin UI shows email as disabled and you share
codes/links manually — generation still works.

### Sharing options in the UI

Each recent invite row offers: copy code, copy pre-filled redeem link, copy a
ready-to-paste DM message, and (when email is enabled) resend. Status is shown
as Active / Used / Expired.

---

## 3. Bad-debt & liquidation harness (testnet only)

This drives the full overdue → liquidation lifecycle from the UI so you don't
need `cast`. It is **disabled on Polygon mainnet** (chain id 137) and requires
the keeper hot wallet (`KEEPER_PRIVATE_KEY`) to be loaded.

UI: the amber "Testnet tools" panel on `/admin`
(`apps/web/src/components/admin/TestnetTools.tsx`).
API: `services/api/internal/httpapi/admin_testnet.go`.

### Lifecycle

```
active ─► (maturity passes) ─► overdue ─┬─► closed_repaid        (repaid within grace)
                                        └─► liquidation_pending ─► closed_liquidated
```

### Step-by-step

1. **Open a test loan** via `/borrow` with a short maturity, and wait for its
   maturity timestamp to pass. It now shows as a _matured Active_ loan.

2. **Step 1 — Shorten the grace period.** Set a small value (e.g. `60` seconds)
   via `POST /admin/testnet/set-grace-period { seconds }`
   → `RelayLoanManager.setGracePeriod`. This makes the keeper transition
   Overdue → LiquidationPending in seconds instead of the 48h default.
   Allowed range: `(0, 30 days]`.

3. **Step 2 — Force overdue.** Click `markOverdue` on the matured loan
   → `POST /admin/testnet/force-overdue { loanId }`
   → `RelayLoanManager.markOverdue`. The reconciler picks up the on-chain event
   and flips the DB loan to `overdue`, then (after the now-short grace window)
   the keeper drives it to `liquidation_pending`.

4. **Step 3 — Execute the plan.** Once the loan is `liquidation_pending`, click
   `execute-plan` → `POST /admin/testnet/execute-plan { loanId }`. The API calls
   `RelayLiquidationExecutor.openPlan(loanId, borrower, outstandingDebt,
opsFlatFee, opsResidualBps)`, waits ~4s for it to mine, then `finalize(loanId)`.
   The response returns both tx hashes. The loan settles to `closed_liquidated`.

   Optional body fields: `opsFlatFeeAtomic` (default `500000` = 0.50 USDC) and
   `opsResidualPctBps` (default `500` = 5%).

### Notes & guardrails

- `execute-plan` refuses to run unless the DB loan state is
  `liquidation_pending` (returns `409 bad_state` otherwise). If Step 2 just ran,
  wait for the reconciler/keeper to advance the state before Step 3.
- `executeMerge` / `executeRedeem` are intentionally skipped here — this harness
  targets the YES-only "100% bad debt" path.
- The keeper wallet (`KEEPER_PRIVATE_KEY`) must hold `LM_KEEPER_ROLE` on the
  LoanManager and `KEEPER_ROLE` on the executor (the deploy script grants both
  to the deployer address).
- All three endpoints sit behind the same admin allowlist as the rest of
  `/admin/*`, plus the testnet + keeper gates.

### Verifying it worked

- Each button surfaces a toast with a block-explorer link per tx.
- `/loans/:id` flips state live via the SSE hub (no refresh needed).
- The Go E2E test `TestE2E_FullLiquidationLifecycle_WithBadDebt` exercises the
  same pipeline end-to-end.

---

## 4. Other admin tools

- **Resync a stuck loan:** `POST /admin/loans/:loanId/resync` — re-reads the
  latest repay receipt and writes closed state synchronously when the reconciler
  is lagging.
- **Markets / allowlist:** `POST /admin/markets` to add Polymarket conditions.
- **System status / drift / categories:** read-only dashboards on `/admin`.
