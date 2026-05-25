-- ─────────────────────────────────────────────────────────────────────────
-- Revalon Finance — Migration 007
-- Repayment / Liquidation / Grace-Period / Bad-Debt schema upgrade.
--
-- Driven by /Users/meet/Downloads/revalon_repay_liquidation_design.html
-- (sections 2-7) and the Solidity changes in RelayLoanManager and
-- RelayLiquidationExecutor introduced in this PR.
--
-- All amounts remain BIGINT/NUMERIC(78,0) atomic units (6-decimal USDC).
-- We intentionally only ALTER existing tables in additive, idempotent ways
-- so that hot rollouts stay reversible.
-- ─────────────────────────────────────────────────────────────────────────

-- ── 1. loans: expanded state machine + finalisation accounting ───────────
--
-- New states map 1:1 onto RelayLoanManager.LoanState:
--    active                  → 1 Active
--    overdue                 → 3 Overdue  (matured, inside grace window)
--    liquidation_pending     → 4 LiquidationPending (grace expired, executor cleared)
--    liquidation_planned     (kept for backwards compatibility, treated as a synonym
--                             of liquidation_pending during reconciler reads)
--    closed_repaid           → 2 Repaid
--    closed_liquidated       → 5 Liquidated  (recovered ≥ debt or partial)
--    closed_bad_debt         → 5 Liquidated AND badDebt=true  (denormalised flag for UI)
--
-- The CHECK constraint is recreated rather than ALTERED — Postgres only
-- supports replacing CHECK constraints by drop+add.

ALTER TABLE loans
    DROP CONSTRAINT IF EXISTS loans_state_check;

ALTER TABLE loans
    ADD CONSTRAINT loans_state_check
    CHECK (state IN (
        'pending',
        'active',
        'overdue',
        'liquidation_planned',    -- legacy alias, mapped to liquidation_pending
        'liquidation_pending',
        'closed_repaid',
        'closed_liquidated',
        'closed_bad_debt'
    ));

-- Wall-clock at which the grace window expires (matches LoanRecord.gracePeriodEndsAt).
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS grace_period_ends_at_unix BIGINT;

-- Snapshot of the active grace-period (seconds) at the time the loan was opened,
-- so historical UI can reproduce countdowns even if governance later changes the value.
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS grace_period_seconds INT NOT NULL DEFAULT 172800;

-- Mirrors LoanRecord.badDebt — true when liquidation closed with shortfall.
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS bad_debt BOOLEAN NOT NULL DEFAULT FALSE;

-- Liquidation finalisation outcomes (denormalised mirror of LoanClosedByLiquidation event).
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS recovered_usdc_atomic    NUMERIC(78,0);
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS ops_fee_atomic           NUMERIC(78,0);
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS surplus_returned_atomic  NUMERIC(78,0);
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS lender_haircut_atomic    NUMERIC(78,0);
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS reserve_drawn_atomic     NUMERIC(78,0);

-- Allow close_reason 'bad_debt' so reconciler can distinguish full liquidation
-- from shortfall liquidation when emitting audit events.
ALTER TABLE loans
    DROP CONSTRAINT IF EXISTS loans_close_reason_check;
ALTER TABLE loans
    ADD CONSTRAINT loans_close_reason_check
    CHECK (close_reason IS NULL OR close_reason IN (
        'repaid','liquidated','expired_dispute','bad_debt'
    ));

CREATE INDEX IF NOT EXISTS idx_loans_grace_window
    ON loans (state, grace_period_ends_at_unix)
    WHERE state IN ('overdue', 'liquidation_pending');

CREATE INDEX IF NOT EXISTS idx_loans_maturity_active
    ON loans (maturity_ts)
    WHERE state = 'active';

-- ── 2. liquidation_plans: align with executor on-chain plan ──────────────

ALTER TABLE liquidation_plans
    DROP CONSTRAINT IF EXISTS liquidation_plans_state_check;
ALTER TABLE liquidation_plans
    ADD CONSTRAINT liquidation_plans_state_check
    CHECK (state IN (
        'draft',
        'approved',
        'opened',          -- openPlan tx confirmed on-chain
        'executing',
        'finalised',
        'aborted',
        'closed_bad_debt'  -- denormalised: finalised AND badDebt
    ));

-- Mirrors the executor's Plan struct.
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS executor_address            TEXT;
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS borrower_address            TEXT;
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS outstanding_debt_atomic     NUMERIC(78,0);
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS ops_flat_fee_atomic         NUMERIC(78,0) NOT NULL DEFAULT 500000;        -- 0.50 USDC
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS ops_residual_pct_bps        INT           NOT NULL DEFAULT 500;           -- 5%
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS recovered_floor_atomic      NUMERIC(78,0) NOT NULL DEFAULT 0;
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS residual_usdc_atomic        NUMERIC(78,0) NOT NULL DEFAULT 0;
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS ops_fee_charged_atomic      NUMERIC(78,0);
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS lender_haircut_atomic       NUMERIC(78,0);
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS bad_debt                    BOOLEAN       NOT NULL DEFAULT FALSE;

-- Classifier inputs/outputs.
-- `uma_resolved_at_plan` snapshots payoutDenominator>0 status when openPlan ran.
-- `path_chosen` captures the planner's strategy.
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS uma_resolved_at_plan        BOOLEAN       NOT NULL DEFAULT FALSE;
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS path_chosen                 TEXT
        CHECK (path_chosen IS NULL OR path_chosen IN ('merge_only','redeem','mixed'));

ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS opened_tx_hash              TEXT;
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS finalised_tx_hash           TEXT;
ALTER TABLE liquidation_plans
    ADD COLUMN IF NOT EXISTS opened_at                   TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_liquidation_plan_per_loan
    ON liquidation_plans (loan_id)
    WHERE state IN ('draft','approved','opened','executing');

-- ── 3. liquidation_steps: full traceability per step ─────────────────────

-- Add merge-pair / redeem / residual context.
ALTER TABLE liquidation_steps
    ADD COLUMN IF NOT EXISTS yes_token_id        NUMERIC(78,0);
ALTER TABLE liquidation_steps
    ADD COLUMN IF NOT EXISTS no_token_id         NUMERIC(78,0);
ALTER TABLE liquidation_steps
    ADD COLUMN IF NOT EXISTS index_set           INT;
ALTER TABLE liquidation_steps
    ADD COLUMN IF NOT EXISTS winning_token_id    NUMERIC(78,0);
ALTER TABLE liquidation_steps
    ADD COLUMN IF NOT EXISTS submitted_tx_hash   TEXT;
ALTER TABLE liquidation_steps
    ADD COLUMN IF NOT EXISTS executed_at         TIMESTAMPTZ;
ALTER TABLE liquidation_steps
    ADD COLUMN IF NOT EXISTS error_reason        TEXT;

CREATE INDEX IF NOT EXISTS idx_liquidation_steps_state
    ON liquidation_steps (state, plan_id);

-- ── 4. keeper_jobs ───────────────────────────────────────────────────────
-- Scheduling/idempotency log for the Go keeper service.
-- Every periodic action (maturity check, plan opening, step execution,
-- finalisation) inserts a row here so we have a durable audit trail and
-- can debounce re-runs across leader elections.

CREATE TABLE IF NOT EXISTS keeper_jobs (
    job_id         BIGSERIAL PRIMARY KEY,
    job_type       TEXT NOT NULL
                   CHECK (job_type IN (
                       'maturity_check',          -- markOverdue at maturity
                       'liquidation_trigger',     -- triggerLiquidation after grace
                       'plan_open',               -- openPlan
                       'plan_execute_merge',
                       'plan_execute_redeem',
                       'plan_record_residual',
                       'plan_finalize',
                       'uma_request',             -- ask UMA for resolution
                       'uma_poll'                 -- poll UMA resolution status
                   )),
    target_id      TEXT NOT NULL,                 -- loan_id or plan_id (hex/uuid)
    payload_json   JSONB NOT NULL DEFAULT '{}'::jsonb,
    state          TEXT NOT NULL DEFAULT 'queued'
                   CHECK (state IN ('queued','running','succeeded','failed','skipped')),
    attempts       INT  NOT NULL DEFAULT 0,
    next_run_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_run_at    TIMESTAMPTZ,
    last_error     TEXT,
    tx_hash        TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_keeper_jobs_due
    ON keeper_jobs (state, next_run_at)
    WHERE state IN ('queued','failed');

CREATE INDEX IF NOT EXISTS idx_keeper_jobs_target
    ON keeper_jobs (target_id, job_type, state);

-- ── 5. bad_debt_ledger ───────────────────────────────────────────────────
-- One row per BadDebtAbsorbed event emitted by RelayLendingPool.
-- Helps the dashboard render the cumulative reserve draw-downs &
-- lender haircuts.

CREATE TABLE IF NOT EXISTS bad_debt_ledger (
    id                    BIGSERIAL PRIMARY KEY,
    loan_id               TEXT REFERENCES loans(loan_id),
    plan_id               UUID REFERENCES liquidation_plans(plan_id),
    shortfall_atomic      NUMERIC(78,0) NOT NULL,
    from_reserve_atomic   NUMERIC(78,0) NOT NULL,
    lender_haircut_atomic NUMERIC(78,0) NOT NULL,
    block_number          BIGINT NOT NULL,
    tx_hash               TEXT   NOT NULL,
    log_index             INT    NOT NULL,
    observed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tx_hash, log_index)
);

CREATE INDEX IF NOT EXISTS idx_bad_debt_loan
    ON bad_debt_ledger (loan_id);

-- ── 6. uma_requests ──────────────────────────────────────────────────────
-- Optimistic-oracle requests we have submitted (Amoy testnet first).
-- The liquidation planner inspects this table before deciding redeem vs
-- merge-only paths.

CREATE TABLE IF NOT EXISTS uma_requests (
    id                BIGSERIAL PRIMARY KEY,
    condition_id      TEXT NOT NULL,
    market_source     TEXT NOT NULL CHECK (market_source IN ('polymarket','kalshi','mock')),
    ancillary_data    BYTEA,                                        -- exact UMA payload
    request_timestamp BIGINT,                                       -- UMA request `timestamp`
    requester         TEXT,                                         -- our requester address
    reward_atomic     NUMERIC(78,0) NOT NULL DEFAULT 0,
    bond_atomic       NUMERIC(78,0) NOT NULL DEFAULT 0,
    state             TEXT NOT NULL DEFAULT 'pending'
                      CHECK (state IN ('pending','proposed','disputed','resolved','settled','expired')),
    proposed_price    NUMERIC(78,0),
    resolved_price    NUMERIC(78,0),
    resolution_tx     TEXT,
    submitted_tx      TEXT,
    submitted_at      TIMESTAMPTZ,
    resolved_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (condition_id, request_timestamp)
);

CREATE INDEX IF NOT EXISTS idx_uma_requests_condition
    ON uma_requests (condition_id, state);

-- ── 7. system_config: add liquidation tunables ───────────────────────────

ALTER TABLE system_config
    ADD COLUMN IF NOT EXISTS grace_period_seconds       INT NOT NULL DEFAULT 172800;       -- 48h
ALTER TABLE system_config
    ADD COLUMN IF NOT EXISTS ops_flat_fee_atomic        NUMERIC(78,0) NOT NULL DEFAULT 500000;
ALTER TABLE system_config
    ADD COLUMN IF NOT EXISTS ops_residual_pct_bps       INT NOT NULL DEFAULT 500;
ALTER TABLE system_config
    ADD COLUMN IF NOT EXISTS liquidation_executor_addr  TEXT;
ALTER TABLE system_config
    ADD COLUMN IF NOT EXISTS keeper_relayer_addr        TEXT;

COMMENT ON COLUMN system_config.grace_period_seconds IS
  'Mirrors RelayLoanManager.gracePeriod — borrower-friendly window after maturity before liquidation can be triggered.';
COMMENT ON COLUMN system_config.ops_flat_fee_atomic IS
  'Flat operations fee charged from recovered USDC on every executed liquidation plan (0.50 USDC at launch).';
COMMENT ON COLUMN system_config.ops_residual_pct_bps IS
  'Additional ops fee taken from residual sale proceeds (bps; 500 = 5%).';
