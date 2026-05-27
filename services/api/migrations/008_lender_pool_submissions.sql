-- ─────────────────────────────────────────────────────────────────────────
-- Revalon Finance — Migration 008
-- lender_pool_submissions: receipt-based fast-path for pool deposits / withdraws.
--
-- The block-by-block log scanner is rate-limited to a 10-block window on the
-- free Alchemy tier (`maxBlocksPerPoll`). After any non-trivial chain backlog
-- it can take hours to reach a freshly submitted deposit / withdraw tx, leaving
-- the lender's `lender_positions` row (and the /portfolio + /earn UIs) stale.
--
-- The reconciler already has the symmetric pattern for loans
-- (`backfillPendingOpenSubmissions` / `backfillPendingRepaySubmissions`) which
-- fetches `eth_getTransactionReceipt` directly (NOT subject to the log-window
-- cap), parses logs from the receipt, and applies them — closing stuck flows
-- in seconds instead of hours.
--
-- This table is the persistence half of that pattern for the pool side:
--
--   POST /pool/{deposit,withdraw}-submission → INSERT row here (indexed_at=NULL)
--   reconciler tick → SELECT WHERE indexed_at IS NULL → fetch receipt → apply
--     Deposited/Withdrawn → set indexed_at = now() → publish SSE event.
--
-- Idempotent on `tx_hash` so the UI can re-submit safely (e.g. on retry).
-- ─────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS lender_pool_submissions (
    id              BIGSERIAL PRIMARY KEY,
    lender_address  TEXT        NOT NULL,
    tx_hash         TEXT        NOT NULL,
    kind            TEXT        NOT NULL CHECK (kind IN ('deposit', 'withdraw')),
    -- For 'deposit' this is the USDC paid in (atomic). For 'withdraw' it is
    -- the rlUSDC burned (atomic). The reconciler does not trust this value —
    -- it re-reads from the chain receipt before mutating lender_positions. We
    -- keep it for debugging / support traces.
    amount_atomic   NUMERIC(78,0) NOT NULL DEFAULT 0,
    submitted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    indexed_at      TIMESTAMPTZ,
    UNIQUE (tx_hash)
);

-- Tiny partial index — only the unindexed rows participate in the reconciler
-- poll, so this stays a few-row scan even after years of submissions.
CREATE INDEX IF NOT EXISTS idx_lender_pool_subs_pending
    ON lender_pool_submissions (submitted_at)
    WHERE indexed_at IS NULL;

-- Lender-keyed history index for support/admin tools.
CREATE INDEX IF NOT EXISTS idx_lender_pool_subs_lender
    ON lender_pool_submissions (lender_address, submitted_at DESC);
