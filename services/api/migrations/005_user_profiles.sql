-- Per-Privy-user display name (JWT subject = privy_user_id). Optional; used for
-- in-app greetings independent of wallet address or OAuth profile hints.

CREATE TABLE IF NOT EXISTS user_profiles (
    privy_user_id TEXT PRIMARY KEY,
    display_name  TEXT NOT NULL CHECK (
        char_length(display_name) >= 1
        AND char_length(display_name) <= 64
    ),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_updated
    ON user_profiles (updated_at DESC);
