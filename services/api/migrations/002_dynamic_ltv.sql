-- ───────────────────────────────────────────────────────────
-- Revalon Finance — Dynamic LTV Engine + Resolution Probability Drift Monitor
-- Adds 5 tables consumed by:
--   internal/underwriting   — LTVEngine, MarketFeatures
--   internal/marketsync     — FeatureSyncService (Predexy → cache)
--   internal/drift          — DriftMonitor goroutine
--   internal/quotes         — per-condition dynamic LTV at quote time
--
-- All amounts remain BIGINT atomic units (USDC, 6 decimals). No floats.
-- ───────────────────────────────────────────────────────────

-- ── market_features_cache ─────────────────────────────────
-- Populated every FEATURE_SYNC_INTERVAL_MINUTES by FeatureSyncService.
-- Read by LTVEngine at quote time (per condition_id).
CREATE TABLE IF NOT EXISTS market_features_cache (
    id                            BIGSERIAL PRIMARY KEY,
    condition_id                  TEXT NOT NULL,
    platform                      TEXT NOT NULL,
    snapshot_ts                   TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- Price signals (from arbitrage feed)
    yes_price_atomic              BIGINT NOT NULL,
    no_price_atomic               BIGINT NOT NULL,
    bid_ask_spread_bps            INTEGER NOT NULL,
    implied_prob                  NUMERIC(6,4) NOT NULL,
    cross_platform_deviation_bps  INTEGER NOT NULL DEFAULT 0,
    best_arb_profit_per_100       BIGINT NOT NULL DEFAULT 0,
    arb_confidence                TEXT NOT NULL DEFAULT 'none', -- high|medium|low|none

    -- Volume / liquidity (from markets discover feed)
    volume_24h_atomic             BIGINT NOT NULL,
    total_liquidity_atomic        BIGINT NOT NULL,

    -- Market metadata
    category                      TEXT NOT NULL,                -- sports|politics|crypto|finance|geopolitics|other
    expiry_ts                     TIMESTAMPTZ,
    days_to_expiry                INTEGER NOT NULL,
    resolution_objectivity        TEXT NOT NULL DEFAULT 'unknown', -- objective|subjective|unknown

    -- Derived signals
    prob_distance_from_50         NUMERIC(6,4) NOT NULL,
    liquidity_tier                TEXT NOT NULL,                -- high|medium|low|illiquid

    data_source                   TEXT NOT NULL,
    created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (condition_id, platform, snapshot_ts)
);
CREATE INDEX IF NOT EXISTS idx_mfc_condition_ts
    ON market_features_cache (condition_id, snapshot_ts DESC);
CREATE INDEX IF NOT EXISTS idx_mfc_expiry
    ON market_features_cache (expiry_ts);

-- ── ltv_decisions ─────────────────────────────────────────
-- One row per (quote, condition) for full audit trail + future ML training.
-- close_reason / loan_closed_at / bad_debt_occurred filled by reconciler when
-- the loan transitions to closed_repaid or closed_liquidated.
CREATE TABLE IF NOT EXISTS ltv_decisions (
    id                       BIGSERIAL PRIMARY KEY,
    decision_id              UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
    quote_id                 UUID REFERENCES quotes(quote_id),
    loan_id                  TEXT,
    condition_id             TEXT NOT NULL,
    features_snapshot_id     BIGINT REFERENCES market_features_cache(id),

    base_ltv_floor_bps       INTEGER NOT NULL,
    base_ltv_risk_bps        INTEGER NOT NULL,

    multiplier_time          NUMERIC(6,4) NOT NULL,
    multiplier_prob          NUMERIC(6,4) NOT NULL,
    multiplier_liquidity     NUMERIC(6,4) NOT NULL,
    multiplier_spread        NUMERIC(6,4) NOT NULL,
    multiplier_xplatform     NUMERIC(6,4) NOT NULL,
    multiplier_category      NUMERIC(6,4) NOT NULL,
    multiplier_objectivity   NUMERIC(6,4) NOT NULL,
    multiplier_total         NUMERIC(6,4) NOT NULL,

    computed_ltv_floor_bps   INTEGER NOT NULL,
    computed_ltv_risk_bps    INTEGER NOT NULL,
    hard_cap_applied         BOOLEAN NOT NULL DEFAULT FALSE,
    explanation_text         TEXT,
    fallback_used            BOOLEAN NOT NULL DEFAULT FALSE,

    loan_closed_at           TIMESTAMPTZ,
    close_reason             TEXT,
    bad_debt_occurred        BOOLEAN,

    created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ltv_dec_quote ON ltv_decisions (quote_id);
CREATE INDEX IF NOT EXISTS idx_ltv_dec_loan  ON ltv_decisions (loan_id);
CREATE INDEX IF NOT EXISTS idx_ltv_dec_cond  ON ltv_decisions (condition_id, created_at DESC);

-- ── drift_states ──────────────────────────────────────────
-- One row per (loan, condition). Baseline written at loan-open by reconciler;
-- DriftMonitor goroutine updates current_* + alert state every poll cycle.
CREATE TABLE IF NOT EXISTS drift_states (
    id                            BIGSERIAL PRIMARY KEY,
    loan_id                       TEXT NOT NULL,
    condition_id                  TEXT NOT NULL,

    baseline_yes_price            BIGINT NOT NULL,
    baseline_implied_prob         NUMERIC(6,4) NOT NULL,
    baseline_residual_yes_qty     NUMERIC(78,0) NOT NULL,
    baseline_residual_no_qty      NUMERIC(78,0) NOT NULL,
    baseline_residual_value       BIGINT NOT NULL,
    baseline_volume_24h           BIGINT NOT NULL,
    baseline_xplatform_bps        INTEGER NOT NULL DEFAULT 0,

    current_yes_price             BIGINT NOT NULL DEFAULT 0,
    current_implied_prob          NUMERIC(6,4) NOT NULL DEFAULT 0,
    current_volume_24h            BIGINT NOT NULL DEFAULT 0,
    current_liquidity             BIGINT NOT NULL DEFAULT 0,
    current_xplatform_bps         INTEGER NOT NULL DEFAULT 0,
    current_residual_value        BIGINT NOT NULL DEFAULT 0,

    absolute_drift_bps            INTEGER NOT NULL DEFAULT 0,
    direction                     TEXT NOT NULL DEFAULT 'stable',
    drift_velocity_bps_per_hour   NUMERIC(10,4) NOT NULL DEFAULT 0,
    residual_value_pct_of_orig    NUMERIC(6,4) NOT NULL DEFAULT 1,
    volume_decay_pct              NUMERIC(6,4) NOT NULL DEFAULT 0,

    alert_level                   TEXT NOT NULL DEFAULT 'none',
    prior_alert_level             TEXT NOT NULL DEFAULT 'none',
    last_alert_sent_at            TIMESTAMPTZ,
    prior_check_at                TIMESTAMPTZ,
    prior_implied_prob            NUMERIC(6,4),
    last_checked_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    check_count                   INTEGER NOT NULL DEFAULT 0,

    created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (loan_id, condition_id)
);
CREATE INDEX IF NOT EXISTS idx_drift_alert ON drift_states (alert_level, last_checked_at DESC);

-- ── drift_alerts ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS drift_alerts (
    id                BIGSERIAL PRIMARY KEY,
    loan_id           TEXT NOT NULL,
    condition_id      TEXT NOT NULL,
    alert_level       TEXT NOT NULL,                  -- yellow|orange|red
    trigger_reasons   JSONB NOT NULL,                 -- array of reason codes
    metrics_snapshot  JSONB NOT NULL,                 -- DriftMetrics dump
    borrower_address  TEXT NOT NULL,
    notified          BOOLEAN NOT NULL DEFAULT FALSE,
    resolved_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_drift_alerts_loan ON drift_alerts (loan_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_drift_alerts_level ON drift_alerts (alert_level, created_at DESC);

-- ── pool_category_state ───────────────────────────────────
-- Per-category caps enforced in quote validation. Caps are % of pool TVL in bps.
CREATE TABLE IF NOT EXISTS pool_category_state (
    category             TEXT PRIMARY KEY,
    outstanding_atomic   NUMERIC(78,0) NOT NULL DEFAULT 0,
    max_pct_bps          INTEGER NOT NULL,
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO pool_category_state (category, max_pct_bps) VALUES
    ('sports',      3000),
    ('politics',    2000),
    ('finance',     3000),
    ('crypto',      1500),
    ('geopolitics', 1000),
    ('other',       2000)
ON CONFLICT (category) DO NOTHING;

-- ── loans table additions (additive) ──────────────────────
ALTER TABLE loans
    ADD COLUMN IF NOT EXISTS category         TEXT,
    ADD COLUMN IF NOT EXISTS ltv_decision_id  UUID;
CREATE INDEX IF NOT EXISTS idx_loans_category ON loans (category, state);
