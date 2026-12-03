"""SQLite3 WAL connection manager, atomic transaction helper, and DDL initializer."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from config import get_db_path

DDL_STATEMENTS: str = """
-- 1. Bank & FX Accounts
CREATE TABLE IF NOT EXISTS accounts (
    id                    TEXT PRIMARY KEY,
    client_id             TEXT NOT NULL,
    bank_name             TEXT NOT NULL,
    account_number_masked TEXT NOT NULL,
    account_type          TEXT NOT NULL CHECK (account_type IN ('CURRENT', 'OD_CC', 'EEFC_FX', 'SAVINGS')),
    currency              TEXT NOT NULL DEFAULT 'INR',
    current_balance       REAL NOT NULL DEFAULT 0.0,
    od_limit              REAL NOT NULL DEFAULT 0.0,
    ifsc_or_swift         TEXT,
    is_primary            INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
    last_synced_at        TEXT NOT NULL,
    created_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_accounts_client ON accounts(client_id);

-- 2. Staged & Committed Bank Statement Import Batches
CREATE TABLE IF NOT EXISTS bank_statements_batches (
    id                         TEXT PRIMARY KEY,
    client_id                  TEXT NOT NULL,
    account_id                 TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    filename                   TEXT NOT NULL,
    file_format                TEXT NOT NULL CHECK (file_format IN ('CSV', 'TSV', 'XLSX', 'XLS', 'PDF_TEXT', 'PDF_OCR', 'SAMPLE_GENERATED')),
    status                     TEXT NOT NULL CHECK (status IN ('STAGED', 'COMMITTED', 'DISCARDED')),
    detected_columns_json      TEXT NOT NULL DEFAULT '[]',
    total_rows_parsed          INTEGER NOT NULL DEFAULT 0,
    potential_duplicates_count INTEGER NOT NULL DEFAULT 0,
    committed_rows_count       INTEGER NOT NULL DEFAULT 0,
    staged_payload_json        TEXT NOT NULL DEFAULT '[]',
    warnings_json              TEXT NOT NULL DEFAULT '[]',
    uploaded_by                TEXT NOT NULL,
    created_at                 TEXT NOT NULL,
    committed_at               TEXT
);
CREATE INDEX IF NOT EXISTS idx_batches_client_status ON bank_statements_batches(client_id, status);

-- 3. Invoices (OCR Extracted, Sample Ingested, or Seeded AR/AP)
CREATE TABLE IF NOT EXISTS invoices (
    id                       TEXT PRIMARY KEY,
    client_id                TEXT NOT NULL,
    source_filename          TEXT,
    file_sha256              TEXT,
    doc_type                 TEXT NOT NULL CHECK (doc_type IN ('PO_INVOICE', 'NON_PO_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE')),
    direction                TEXT NOT NULL CHECK (direction IN ('RECEIVABLE', 'PAYABLE')),
    invoice_number           TEXT NOT NULL,
    po_number                TEXT,
    reference_invoice_number TEXT,
    counterparty_name        TEXT NOT NULL,
    counterparty_tax_id      TEXT,
    issue_date               TEXT NOT NULL,
    original_date_raw        TEXT,
    due_date                 TEXT,
    currency                 TEXT NOT NULL DEFAULT 'INR',
    subtotal_amount          REAL NOT NULL DEFAULT 0.0,
    tax_amount               REAL NOT NULL DEFAULT 0.0,
    gross_amount             REAL NOT NULL CHECK (gross_amount >= 0),
    signed_amount            REAL NOT NULL,
    fx_rate_to_inr           REAL NOT NULL DEFAULT 1.0,
    signed_amount_inr        REAL NOT NULL,
    paid_amount              REAL NOT NULL DEFAULT 0.0,
    status                   TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'APPLIED_CREDIT', 'DISPUTED')),
    page_count               INTEGER NOT NULL DEFAULT 1,
    pages_ocr_processed      INTEGER NOT NULL DEFAULT 1,
    ocr_engine               TEXT NOT NULL CHECK (ocr_engine IN ('EMBEDDED_TEXT', 'RAPIDOCR', 'PYTESSERACT', 'MANUAL', 'SEED')),
    ocr_confidence           REAL NOT NULL DEFAULT 1.0,
    line_items_json          TEXT NOT NULL DEFAULT '[]',
    extracted_fields_json    TEXT NOT NULL DEFAULT '{}',
    raw_ocr_text             TEXT,
    warnings_json            TEXT NOT NULL DEFAULT '[]',
    reconciled_txn_id        TEXT,
    human_reviewed           INTEGER NOT NULL DEFAULT 0 CHECK (human_reviewed IN (0, 1)),
    created_at               TEXT NOT NULL,
    updated_at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invoices_client_status ON invoices(client_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_sha256 ON invoices(client_id, file_sha256);

-- 4. Bank Transactions Ledger (Imported, Manual, Seeded, or Adapter Synced)
CREATE TABLE IF NOT EXISTS bank_transactions (
    id                     TEXT PRIMARY KEY,
    client_id              TEXT NOT NULL,
    account_id             TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    batch_id               TEXT REFERENCES bank_statements_batches(id) ON DELETE SET NULL,
    source_type            TEXT NOT NULL CHECK (source_type IN ('STATEMENT_IMPORT', 'MANUAL_ENTRY', 'SEED', 'CBS_ADAPTER')),
    source_row_index       INTEGER,
    is_user_added          INTEGER NOT NULL DEFAULT 0 CHECK (is_user_added IN (0, 1)),
    txn_date               TEXT NOT NULL,
    value_date             TEXT,
    description            TEXT NOT NULL,
    counterparty           TEXT,
    reference_no           TEXT,
    direction              TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
    amount                 REAL NOT NULL CHECK (amount >= 0),
    currency               TEXT NOT NULL DEFAULT 'INR',
    fx_rate_to_inr         REAL NOT NULL DEFAULT 1.0,
    amount_inr             REAL NOT NULL,
    running_balance        REAL,
    category               TEXT NOT NULL,
    sub_category           TEXT,
    reconciliation_status  TEXT NOT NULL DEFAULT 'UNMATCHED' CHECK (reconciliation_status IN ('UNMATCHED', 'SUGGESTED', 'MATCHED', 'EXCLUDED')),
    matched_invoice_id     TEXT REFERENCES invoices(id) ON DELETE SET NULL,
    dedup_fingerprint      TEXT NOT NULL,
    is_potential_duplicate INTEGER NOT NULL DEFAULT 0 CHECK (is_potential_duplicate IN (0, 1)),
    raw_extra_columns_json TEXT NOT NULL DEFAULT '{}',
    custom_tags_json       TEXT NOT NULL DEFAULT '[]',
    custom_metadata_json   TEXT NOT NULL DEFAULT '{}',
    notes                  TEXT,
    created_at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_txns_client_date ON bank_transactions(client_id, txn_date DESC);
CREATE INDEX IF NOT EXISTS idx_txns_account_date ON bank_transactions(account_id, txn_date DESC);
CREATE INDEX IF NOT EXISTS idx_txns_fingerprint ON bank_transactions(client_id, dedup_fingerprint);
CREATE INDEX IF NOT EXISTS idx_txns_invoice ON bank_transactions(matched_invoice_id);

-- 5. MSME FX Holdings & Treasury Balances
CREATE TABLE IF NOT EXISTS fx_holdings (
    id                     TEXT PRIMARY KEY,
    client_id              TEXT NOT NULL,
    currency               TEXT NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP', 'SGD', 'HKD', 'THB', 'PHP', 'INR')),
    held_amount            REAL NOT NULL DEFAULT 0.0 CHECK (held_amount >= 0),
    holding_type           TEXT NOT NULL DEFAULT 'EEFC_OR_TREASURY' CHECK (holding_type IN ('EEFC_OR_TREASURY', 'RECEIVABLE_POOL', 'MANUAL_RESERVE')),
    avg_cost_rate_inr      REAL,
    target_conversion_rate REAL,
    notes                  TEXT,
    updated_at             TEXT NOT NULL,
    UNIQUE (client_id, currency, holding_type)
);

-- 6. Cached Daily FX Rates (Frankfurter ECB Live/Historical + Cross-Rates + Fallback)
CREATE TABLE IF NOT EXISTS fx_rates_cache (
    rate_date      TEXT NOT NULL,
    base_currency  TEXT NOT NULL,
    quote_currency TEXT NOT NULL,
    rate           REAL NOT NULL CHECK (rate > 0),
    source         TEXT NOT NULL CHECK (source IN ('FRANKFURTER_ECB', 'DERIVED_CROSS', 'FALLBACK_SYNTHETIC')),
    fetched_at     TEXT NOT NULL,
    PRIMARY KEY (rate_date, base_currency, quote_currency)
);
CREATE INDEX IF NOT EXISTS idx_fx_cache_pair_date ON fx_rates_cache(base_currency, quote_currency, rate_date DESC);

-- 7. Bank RM Client Portfolio Metadata
CREATE TABLE IF NOT EXISTS rm_clients (
    client_id              TEXT PRIMARY KEY,
    owner_user_id          TEXT,
    business_name          TEXT NOT NULL,
    industry               TEXT NOT NULL,
    gstin                  TEXT,
    annual_turnover_inr    REAL NOT NULL,
    primary_rm_id          TEXT NOT NULL,
    primary_rm_name        TEXT NOT NULL,
    relationship_tier      TEXT NOT NULL CHECK (relationship_tier IN ('EMERGING_MSME', 'GROWTH_MSME', 'MID_CORPORATE')),
    base_currency          TEXT NOT NULL DEFAULT 'INR',
    fiscal_year_start      TEXT DEFAULT '04-01',
    pan                    TEXT,
    period_lock_date       TEXT,
    health_score           INTEGER NOT NULL CHECK (health_score BETWEEN 0 AND 100),
    risk_band              TEXT NOT NULL CHECK (risk_band IN ('LOW', 'MODERATE', 'WATCH', 'HIGH')),
    primary_bank_share_pct REAL NOT NULL DEFAULT 0.0,
    last_activity_at       TEXT NOT NULL,
    created_at             TEXT NOT NULL
);

-- 8. Granular Customer Consent Records
CREATE TABLE IF NOT EXISTS consents (
    id                TEXT PRIMARY KEY,
    client_id         TEXT NOT NULL REFERENCES rm_clients(client_id) ON DELETE CASCADE,
    grantee_role      TEXT NOT NULL CHECK (grantee_role IN ('BANK_RM', 'AI_ENGINE', 'AA_CONNECTOR')),
    purpose           TEXT NOT NULL,
    scopes_json       TEXT NOT NULL DEFAULT '[]',
    status            TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
    granted_by        TEXT NOT NULL,
    granted_at        TEXT NOT NULL,
    expires_at        TEXT NOT NULL,
    revoked_at        TEXT,
    revocation_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_consents_client_role ON consents(client_id, grantee_role, status);

-- 9. AI / ML Model Execution Telemetry (Explainability & Model Governance)
CREATE TABLE IF NOT EXISTS agent_runs (
    id                  TEXT PRIMARY KEY,
    client_id           TEXT NOT NULL,
    agent_type          TEXT NOT NULL CHECK (agent_type IN ('CASHFLOW_FORECAST', 'FX_PREDICTION', 'INVOICE_OCR', 'STATEMENT_INGESTION', 'BUSINESS_INSIGHTS', 'WC_GAP_ADVISOR', 'RM_BRIEF_GENERATOR')),
    model_name          TEXT NOT NULL,
    model_version       TEXT NOT NULL,
    consent_id          TEXT REFERENCES consents(id) ON DELETE SET NULL,
    input_summary_json  TEXT NOT NULL DEFAULT '{}',
    output_summary_json TEXT NOT NULL DEFAULT '{}',
    confidence_score    REAL,
    explanation         TEXT NOT NULL,
    human_review_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK (human_review_status IN ('NOT_REQUIRED', 'PENDING_REVIEW', 'APPROVED', 'OVERRIDDEN')),
    latency_ms          INTEGER NOT NULL DEFAULT 0,
    created_at          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_client_time ON agent_runs(client_id, created_at DESC);

-- 10. Append-Only Immutable Security & Governance Audit Trail
CREATE TABLE IF NOT EXISTS audit_logs (
    id            TEXT PRIMARY KEY,
    client_id     TEXT NOT NULL,
    actor_id      TEXT NOT NULL,
    actor_role    TEXT NOT NULL CHECK (actor_role IN ('MSME_OWNER', 'MSME_FINANCE', 'BANK_RM', 'SYSTEM', 'AUDITOR')),
    action        TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id   TEXT,
    consent_id    TEXT,
    outcome       TEXT NOT NULL CHECK (outcome IN ('SUCCESS', 'DENIED', 'ERROR')),
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_client_time ON audit_logs(client_id, created_at DESC);

-- 11. Customer-Approved Working Capital Referrals
CREATE TABLE IF NOT EXISTS working_capital_referrals (
    id                      TEXT PRIMARY KEY,
    client_id               TEXT NOT NULL REFERENCES rm_clients(client_id) ON DELETE CASCADE,
    estimated_gap_inr       REAL NOT NULL,
    gap_peak_date           TEXT NOT NULL,
    recommended_facility    TEXT NOT NULL CHECK (recommended_facility IN ('OVERDRAFT_ENHANCEMENT', 'INVOICE_DISCOUNTING', 'EXPORT_PACKING_CREDIT', 'SHORT_TERM_WCTL', 'FX_HEDGING_LINE')),
    requested_amount_inr    REAL NOT NULL,
    rationale               TEXT NOT NULL,
    supporting_metrics_json TEXT NOT NULL DEFAULT '{}',
    status                  TEXT NOT NULL CHECK (status IN ('DRAFT_SUGGESTION', 'MSME_APPROVED', 'SENT_TO_RM', 'RM_IN_PROGRESS', 'DECLINED_BY_MSME', 'BANK_SANCTIONED', 'BANK_CLOSED')),
    consent_id              TEXT REFERENCES consents(id) ON DELETE SET NULL,
    msme_approved_by        TEXT,
    msme_approved_at        TEXT,
    assigned_rm_id          TEXT,
    rm_notes                TEXT,
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wc_referrals_client_status ON working_capital_referrals(client_id, status);

-- 12. Enterprise Users & Authentication Sessions
CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    full_name     TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('MSME_OWNER', 'MSME_FINANCE', 'BANK_RM', 'AUDITOR', 'SYSTEM')),
    client_id     TEXT NOT NULL,
    is_active     INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token         TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at    TEXT NOT NULL,
    created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
"""


def get_connection(db_path: str | Path | None = None) -> sqlite3.Connection:
    """Create a SQLite3 connection configured with WAL mode, foreign keys, and busy timeout."""
    resolved = Path(db_path) if db_path is not None else get_db_path()
    resolved.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(
        str(resolved),
        timeout=10.0,
        isolation_level=None,
        check_same_thread=False,
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    return conn


@contextmanager
def tx(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Execute multi-table writes inside a single BEGIN IMMEDIATE ... COMMIT/ROLLBACK transaction."""
    if conn.in_transaction:
        yield conn
        return
    conn.execute("BEGIN IMMEDIATE;")
    try:
        yield conn
    except Exception:
        try:
            conn.execute("ROLLBACK;")
        except sqlite3.Error:
            pass
        raise
    else:
        conn.execute("COMMIT;")


def get_db() -> Iterator[sqlite3.Connection]:
    """FastAPI dependency yielding a configured SQLite connection per request."""
    conn = get_connection()
    try:
        yield conn
    finally:
        conn.close()


def init_db(db_path: str | Path | None = None) -> None:
    """Initialize all SQLite tables and indexes idempotently."""
    conn = get_connection(db_path)
    try:
        conn.executescript(DDL_STATEMENTS)
        cols = {r[1] for r in conn.execute("PRAGMA table_info(rm_clients)").fetchall()}
        migrations = [
            ("owner_user_id", "TEXT"),
            ("fiscal_year_start", "TEXT DEFAULT '04-01'"),
            ("pan", "TEXT"),
            ("period_lock_date", "TEXT"),
        ]
        migrated = False
        for col_name, col_def in migrations:
            if col_name not in cols:
                conn.execute(f"ALTER TABLE rm_clients ADD COLUMN {col_name} {col_def}")
                migrated = True
        if migrated:
            conn.commit()
    finally:
        conn.close()
