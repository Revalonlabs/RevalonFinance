-- ───────────────────────────────────────────────────────────
-- Revalon Finance — faucet claim ledger (testnet)
-- Tracks every claim from the in-house POL/pUSD/USDC + CTF faucet so we can:
--   • enforce backend-side rate limits (one full claim per wallet per 24h)
--   • show "last claim" + cooldown countdown in the UI
--   • aggregate testnet user-traction metrics for the investor deck
-- INSERT-only at the application layer; UPDATE/DELETE are not used.
-- ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS faucet_claims (
    id              BIGSERIAL PRIMARY KEY,
    wallet_address  TEXT        NOT NULL,
    ip_address      TEXT,
    pusd_atomic     NUMERIC(78, 0) NOT NULL DEFAULT 0,
    usdc_atomic     NUMERIC(78, 0) NOT NULL DEFAULT 0,
    pol_wei         NUMERIC(78, 0) NOT NULL DEFAULT 0,
    markets_minted  JSONB       NOT NULL DEFAULT '[]'::jsonb,
    tx_hashes       JSONB       NOT NULL DEFAULT '[]'::jsonb,
    success         BOOLEAN     NOT NULL DEFAULT TRUE,
    error_message   TEXT,
    claimed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_faucet_claims_wallet_time
    ON faucet_claims (wallet_address, claimed_at DESC);

CREATE INDEX IF NOT EXISTS idx_faucet_claims_time
    ON faucet_claims (claimed_at DESC);
