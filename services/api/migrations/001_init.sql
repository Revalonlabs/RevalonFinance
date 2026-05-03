-- ───────────────────────────────────────────────────────────
-- Revalon Finance — initial schema
-- All amounts are BIGINT atomic units (USDC, 6 decimals).
-- No floating-point money types anywhere.
-- ───────────────────────────────────────────────────────────

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ── markets ────────────────────────────────────────────────
-- Admin-managed allowlist of supported markets.
CREATE TABLE IF NOT EXISTS markets (
    condition_id     TEXT PRIMARY KEY,
    title            TEXT NOT NULL,
    yes_token_id     NUMERIC(78,0) NOT NULL,
    no_token_id      NUMERIC(78,0) NOT NULL,
    source           TEXT NOT NULL CHECK (source IN ('polymarket','kalshi')),
    status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','resolved')),
    maturity_ts      BIGINT NOT NULL,
    ltv_override_bps INT,
    notes            TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── portfolio_snapshots ────────────────────────────────────
-- Append-only. Snapshots are referenced by quotes (collateral_hash) for replay protection.
CREATE TABLE IF NOT EXISTS portfolio_snapshots (
    snapshot_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    address            TEXT NOT NULL,
    source             TEXT NOT NULL CHECK (source IN ('polymarket','kalshi')),
    floor_atomic       NUMERIC(78,0) NOT NULL,
    risk_atomic        NUMERIC(78,0) NOT NULL,
    unsupported_atomic NUMERIC(78,0) NOT NULL,
    borrowable_atomic  NUMERIC(78,0) NOT NULL,
    snapshot_hash      TEXT NOT NULL,
    breakdown_hash     TEXT NOT NULL,
    observed_block     BIGINT,
    observed_at_unix   BIGINT NOT NULL,
    legs_json          JSONB NOT NULL,
    policy_version     BIGINT NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_snapshots_address_observed
    ON portfolio_snapshots (address, observed_at_unix DESC);
CREATE INDEX IF NOT EXISTS idx_snapshots_hash
    ON portfolio_snapshots (snapshot_hash);

-- ── quotes ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS quotes (
    quote_id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    borrower              TEXT NOT NULL,
    snapshot_id           UUID NOT NULL REFERENCES portfolio_snapshots(snapshot_id),
    principal_atomic      NUMERIC(78,0) NOT NULL,
    fee_atomic            NUMERIC(78,0) NOT NULL,
    debt_at_maturity      NUMERIC(78,0) NOT NULL,
    collateral_hash       TEXT NOT NULL,
    policy_version        BIGINT NOT NULL,
    nonce                 TEXT NOT NULL,
    maturity_ts           BIGINT NOT NULL,
    expires_at            BIGINT NOT NULL,
    settlement_asset      TEXT NOT NULL,
    digest_hex            TEXT NOT NULL,
    signature_hex         TEXT NOT NULL,
    bundle_json           JSONB NOT NULL,
    state                 TEXT NOT NULL DEFAULT 'pending'
                          CHECK (state IN ('pending','consumed','expired')),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    consumed_at           TIMESTAMPTZ,
    consumed_tx_hash      TEXT,
    UNIQUE (borrower, nonce)
);
CREATE INDEX IF NOT EXISTS idx_quotes_borrower_state
    ON quotes (borrower, state, created_at DESC);

-- ── loans ──────────────────────────────────────────────────
-- Chain-materialised. Reconciler is the only writer for state transitions.
CREATE TABLE IF NOT EXISTS loans (
    loan_id                TEXT PRIMARY KEY,                -- bytes32 hex
    quote_id               UUID REFERENCES quotes(quote_id),
    borrower_address       TEXT NOT NULL,
    state                  TEXT NOT NULL
                           CHECK (state IN ('pending','active','liquidation_planned',
                                            'closed_repaid','closed_liquidated')),
    settlement_asset       TEXT NOT NULL,
    principal_atomic       NUMERIC(78,0) NOT NULL,
    fee_atomic             NUMERIC(78,0) NOT NULL,
    debt_at_maturity_atomic NUMERIC(78,0) NOT NULL,
    outstanding_debt_atomic NUMERIC(78,0) NOT NULL,
    collateral_hash        TEXT NOT NULL,
    policy_version         BIGINT NOT NULL,
    opened_at_unix         BIGINT NOT NULL,
    maturity_ts            BIGINT NOT NULL,
    closed_at_unix         BIGINT,
    close_reason           TEXT CHECK (close_reason IN ('repaid','liquidated','expired_dispute')),
    opened_tx_hash         TEXT,
    closed_tx_hash         TEXT,
    health_factor          NUMERIC(20,8),
    last_event_block       BIGINT,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_loans_borrower
    ON loans (borrower_address, state, opened_at_unix DESC);
CREATE INDEX IF NOT EXISTS idx_loans_state
    ON loans (state, maturity_ts);

-- ── loan_collateral ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS loan_collateral (
    id                BIGSERIAL PRIMARY KEY,
    loan_id           TEXT NOT NULL REFERENCES loans(loan_id) ON DELETE CASCADE,
    condition_id      TEXT NOT NULL,
    yes_token_id      NUMERIC(78,0) NOT NULL,
    no_token_id       NUMERIC(78,0) NOT NULL,
    yes_qty_atomic    NUMERIC(78,0) NOT NULL,
    no_qty_atomic     NUMERIC(78,0) NOT NULL,
    floor_pairs_atomic NUMERIC(78,0) NOT NULL,
    residual_atomic   NUMERIC(78,0) NOT NULL,
    residual_side     TEXT,
    source            TEXT NOT NULL,
    UNIQUE (loan_id, condition_id)
);

-- ── loan_events ────────────────────────────────────────────
-- Append-only event log. (tx_hash, log_index) uniqueness gives exactly-once processing.
CREATE TABLE IF NOT EXISTS loan_events (
    id           BIGSERIAL PRIMARY KEY,
    loan_id      TEXT,
    event_type   TEXT NOT NULL,
    block_number BIGINT NOT NULL,
    tx_hash      TEXT NOT NULL,
    log_index    INT NOT NULL,
    payload_json JSONB NOT NULL,
    observed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS idx_loan_events_loan ON loan_events (loan_id, observed_at DESC);

-- ── kalshi_collateral ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS kalshi_collateral (
    id                       BIGSERIAL PRIMARY KEY,
    loan_id                  TEXT NOT NULL REFERENCES loans(loan_id) ON DELETE CASCADE,
    kalshi_account_id        TEXT NOT NULL,
    sub_account_id           TEXT,
    position_snapshot_json   JSONB NOT NULL,
    floor_pairs_atomic       NUMERIC(78,0) NOT NULL,
    on_chain_deposit_atomic  NUMERIC(78,0) NOT NULL DEFAULT 0,
    last_health_check_at     TIMESTAMPTZ,
    last_drawdown_bps        INT
);

-- ── liquidation_plans + steps ─────────────────────────────
CREATE TABLE IF NOT EXISTS liquidation_plans (
    plan_id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    loan_id                       TEXT NOT NULL REFERENCES loans(loan_id),
    state                         TEXT NOT NULL DEFAULT 'draft'
                                  CHECK (state IN ('draft','approved','executing','finalised','aborted')),
    required_recovery_atomic      NUMERIC(78,0) NOT NULL,
    expected_floor_recovery       NUMERIC(78,0) NOT NULL,
    expected_residual_recovery    NUMERIC(78,0) NOT NULL,
    naive_benchmark_atomic        NUMERIC(78,0) NOT NULL,
    surplus_returned_atomic       NUMERIC(78,0),
    shortfall_atomic              NUMERIC(78,0),
    created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
    approved_at                   TIMESTAMPTZ,
    finalised_at                  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_plans_loan ON liquidation_plans (loan_id, state);

CREATE TABLE IF NOT EXISTS liquidation_steps (
    id                       BIGSERIAL PRIMARY KEY,
    plan_id                  UUID NOT NULL REFERENCES liquidation_plans(plan_id) ON DELETE CASCADE,
    step_no                  INT NOT NULL,
    step_type                TEXT NOT NULL CHECK (step_type IN ('merge','redeem','residual_sale')),
    condition_id             TEXT NOT NULL,
    qty_atomic               NUMERIC(78,0) NOT NULL,
    expected_recovery        NUMERIC(78,0) NOT NULL,
    actual_recovery          NUMERIC(78,0),
    state                    TEXT NOT NULL DEFAULT 'pending'
                             CHECK (state IN ('pending','executing','succeeded','failed','skipped')),
    executed_tx_hash         TEXT,
    notes                    TEXT,
    UNIQUE (plan_id, step_no)
);

-- ── lender_positions ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS lender_positions (
    address                  TEXT PRIMARY KEY,
    rl_usdc_balance_atomic   NUMERIC(78,0) NOT NULL DEFAULT 0,
    usdc_deposited_atomic    NUMERIC(78,0) NOT NULL DEFAULT 0,
    usdc_withdrawn_atomic    NUMERIC(78,0) NOT NULL DEFAULT 0,
    yield_earned_atomic      NUMERIC(78,0) NOT NULL DEFAULT 0,
    last_updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── pool_state ─────────────────────────────────────────────
-- Single-row table. Exchange rate stored as NUMERIC scaled by 1e18.
CREATE TABLE IF NOT EXISTS pool_state (
    id                          INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    total_deposits_atomic       NUMERIC(78,0) NOT NULL DEFAULT 0,
    total_lender_assets_atomic  NUMERIC(78,0) NOT NULL DEFAULT 0,
    deployed_capital_atomic     NUMERIC(78,0) NOT NULL DEFAULT 0,
    reserve_fund_atomic         NUMERIC(78,0) NOT NULL DEFAULT 0,
    treasury_paid_atomic        NUMERIC(78,0) NOT NULL DEFAULT 0,
    rl_usdc_supply_atomic       NUMERIC(78,0) NOT NULL DEFAULT 0,
    exchange_rate_e18           NUMERIC(78,0) NOT NULL DEFAULT 1000000000000000000,
    apy_bps                     INT NOT NULL DEFAULT 0,
    utilisation_bps             INT NOT NULL DEFAULT 0,
    zone                        TEXT NOT NULL DEFAULT 'idle',
    last_event_block            BIGINT,
    last_updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO pool_state (id) VALUES (1) ON CONFLICT DO NOTHING;

-- ── pool_apy_points ───────────────────────────────────────
-- Hourly snapshots used to render the /earn 30-day APY chart.
CREATE TABLE IF NOT EXISTS pool_apy_points (
    ts                  BIGINT PRIMARY KEY,
    apy_bps             INT NOT NULL,
    exchange_rate_e18   NUMERIC(78,0) NOT NULL,
    utilisation_bps     INT NOT NULL,
    total_assets_atomic NUMERIC(78,0) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_apy_points_ts ON pool_apy_points (ts DESC);

-- ── kalshi_api_keys ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS kalshi_api_keys (
    api_key_id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    address           TEXT NOT NULL,
    sub_account_id    TEXT,
    encrypted_blob    BYTEA NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at      TIMESTAMPTZ,
    revoked_at        TIMESTAMPTZ,
    UNIQUE (address, sub_account_id)
);

-- ── audit_events ──────────────────────────────────────────
-- INSERT-only at DB level via trigger.
CREATE TABLE IF NOT EXISTS audit_events (
    id            BIGSERIAL PRIMARY KEY,
    type          TEXT NOT NULL,
    actor         TEXT NOT NULL,
    payload_json  JSONB NOT NULL,
    request_id    TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_type_created ON audit_events (type, created_at DESC);

CREATE OR REPLACE FUNCTION audit_events_immutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_events is INSERT-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_events_no_update ON audit_events;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
    FOR EACH ROW EXECUTE FUNCTION audit_events_immutable();

-- ── reconciler_state ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS reconciler_state (
    contract_name      TEXT PRIMARY KEY,
    last_processed_block BIGINT NOT NULL,
    last_run_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── system_config ─────────────────────────────────────────
-- Single-row mirror of policy registry plus operational flags.
CREATE TABLE IF NOT EXISTS system_config (
    id                       INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    system_mode              TEXT NOT NULL DEFAULT 'NORMAL'
                             CHECK (system_mode IN ('NORMAL','QUOTE_PAUSE','BORROW_PAUSE','REPAY_ONLY')),
    paused_reason            TEXT,
    policy_version           BIGINT NOT NULL DEFAULT 1,
    ltv_floor_bps            INT NOT NULL DEFAULT 8500,
    ltv_risk_bps             INT NOT NULL DEFAULT 2500,
    ltv_kalshi_floor_bps     INT NOT NULL DEFAULT 7000,
    ltv_kalshi_risk_bps      INT NOT NULL DEFAULT 1500,
    per_borrower_cap_atomic  NUMERIC(78,0) NOT NULL DEFAULT 500000000,
    global_cap_atomic        NUMERIC(78,0) NOT NULL DEFAULT 10000000000,
    min_loan_principal_atomic NUMERIC(78,0) NOT NULL DEFAULT 100000000,
    quote_validity_seconds   INT NOT NULL DEFAULT 300,
    max_loan_term_seconds    INT NOT NULL DEFAULT 5184000,
    min_loan_term_seconds    INT NOT NULL DEFAULT 86400,
    settlement_asset         TEXT,
    policy_signer            TEXT,
    last_synced_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO system_config (id) VALUES (1) ON CONFLICT DO NOTHING;
