-- Origination fee accounting (collected on-chain at repay via RelayLendingPool.accrueYield).
-- Reconciler records the obligation at LoanOpened and marks collected on LoanRepaid.

CREATE TABLE IF NOT EXISTS loan_fee_ledger (
    loan_id                  TEXT PRIMARY KEY REFERENCES loans(loan_id) ON DELETE CASCADE,
    fee_atomic               NUMERIC(78,0) NOT NULL,
    lender_share_atomic      NUMERIC(78,0) NOT NULL,
    treasury_share_atomic    NUMERIC(78,0) NOT NULL,
    reserve_share_atomic     NUMERIC(78,0) NOT NULL,
    status                   TEXT NOT NULL DEFAULT 'deferred'
                             CHECK (status IN ('deferred', 'collected')),
    collected_tx_hash        TEXT,
    collected_at             TIMESTAMPTZ,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_loan_fee_ledger_status ON loan_fee_ledger (status);
