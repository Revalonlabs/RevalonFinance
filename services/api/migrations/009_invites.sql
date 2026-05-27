-- Private-beta invite codes (DevSecOps plan §5).

CREATE TABLE IF NOT EXISTS invites (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           TEXT NOT NULL,
    invite_code     TEXT NOT NULL UNIQUE,
    invited_by      TEXT NOT NULL,
    allowed_address TEXT,
    used            BOOLEAN NOT NULL DEFAULT FALSE,
    used_by_address TEXT,
    used_at         TIMESTAMPTZ,
    expires_at      TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invites_code ON invites (invite_code);
CREATE INDEX IF NOT EXISTS idx_invites_email ON invites (email);
