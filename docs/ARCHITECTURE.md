# SME Digital CFO — Software Engineering Architecture & API Specification

> **Version**: 1.0.0-MVP  
> **Status**: Implementation Blueprint (Backend + Frontend + ML/OCR + Governance)  
> **Source Alignment**: `CXO Product Concept Deck`, Real Sample Invoices (`sample_data/client_invoices/`), Frankfurter ECB FX Feed

---

## 1. Executive Summary & Architectural Principles

**SME Digital CFO** is a bank-distributed, **CBS-independent** financial intelligence platform serving India's MSME ecosystem and Bank Relationship Managers (RMs) through a **shared intelligence engine** behind **strict role-based access control (RBAC), tenant isolation, purpose limitation, and explicit customer consent**.

### 1.1 Core Design Principles (From CXO Product Foundation)
1. **CBS-Independent Ingestion & White-Label Modularity**: Operates alongside existing Core Banking Systems (CBS), CRM, LOS, Account Aggregator (AA), GST, and ERP connectors without replacing them. All external feeds normalize into a canonical financial ledger.
2. **One Shared Intelligence Engine, Two Consent-Separated Experiences**:
   - **MSME Digital CFO Experience**: Full operational visibility across multi-bank accounts, universal bank statement import, cash-flow forecasting, receivables/payables ageing, multi-currency scanned invoice OCR, FX conversion prediction studio, business anomaly insights, and working-capital gap tools.
   - **Bank RM Intelligence Experience**: Consented portfolio prioritization, financial health & engagement signals, customer-approved working-capital referrals, and explainable conversation briefs—never exposing raw unconsented transactions or supplier invoices.
3. **Trust-by-Design Governance**:
   - Explicit consent lifecycle (`ACTIVE` / `REVOKED` / `EXPIRED`) enforced synchronously at the API boundary.
   - Bank retains sole accountability for credit assessment, KYC, sanction, and regulated decisions; the platform emits **explainable insights and customer-approved referrals only**.
   - Every AI prediction, forecast, OCR extraction, and RM access writes an immutable audit record (`agent_runs` and `audit_logs`).
4. **Zero-Drop "Add Everything" Data Ingestion**: Bank statements (CSV, TSV, XLSX, XLS, text PDF, scanned PDF) never silently drop rows, extra columns, or potential duplicates; users inspect, edit, tag, add manual entries, and commit atomically.
5. **Explainable Quantitative ML**: Cash-flow forecasting and FX conversion timing predictions return confidence intervals, walk-forward calibration metrics, feature attributions, and human-readable assumptions.

---

## 2. System Architecture & Data Flow Diagrams

### 2.1 Layered System Context & Module Topology

```mermaid
flowchart LR
    MSME["MSME Owner / Finance User"] --> FE["React + TypeScript SPA (Vite)"]
    RM["Bank Relationship Manager"] --> FE
    AUD["Compliance / Auditor"] --> FE

    FE -->|REST JSON + X-Actor-Role / X-Client-Id| GW["FastAPI API Gateway & RBAC / Consent Middleware"]

    GW --> R_COCKPIT["Cockpit, AR/AP & Insights Routers"]
    GW --> R_STMT["Universal Bank Statement & Manual Txn Routers"]
    GW --> R_INV["Invoice OCR & Reconciliation Routers"]
    GW --> R_FC["Cash-Flow Forecast Router"]
    GW --> R_FX["FX Studio & Conversion Prediction Router"]
    GW --> R_WC["Working Capital & Referral Routers"]
    GW --> R_RM["Bank RM Workspace Router"]
    GW --> R_GOV["Governance, Consents & Audit Routers"]

    R_STMT --> S_PARSE["Statement Parser Service (CSV/TSV/XLS/XLSX/PDF)"]
    R_INV --> S_OCR["Invoice OCR Service (pypdfium2 + RapidOCR + Tesseract)"]
    R_FX --> S_FX["FX Intelligence & Ridge Forecast Engine (scikit-learn)"]
    R_FC --> S_FC["Cash-Flow Forecasting Engine"]
    R_COCKPIT --> S_INS["Business Insights & AR/AP Ageing Service"]
    R_WC --> S_INS
    R_RM --> S_GOV["Consent & RBAC Governance Service"]
    R_GOV --> S_GOV

    S_PARSE --> DB[("SQLite WAL Database (11 Tables)")]
    S_OCR --> DB
    S_FX --> DB
    S_FC --> DB
    S_INS --> DB
    S_GOV --> DB

    S_FX -->|HTTPS 90d & Spot Sync| ECB["Frankfurter ECB FX API"]
    S_OCR --> FILES["Sample & Uploaded PDFs"]
```

### 2.2 Two-Step Universal Bank Statement Importer ("Add Everything")

```mermaid
sequenceDiagram
    actor User as MSME User
    participant UI as Bank Statements Staging Grid
    participant API as FastAPI /api/bank-statements
    participant Parser as StatementParserService
    participant Recon as ReconciliationService
    participant DB as SQLite Ledger & Audit

    User->>UI: Upload CSV / TSV / XLSX / XLS / PDF (or click Load Sample)
    UI->>API: POST /api/bank-statements/parse (multipart file)
    API->>Parser: Detect format, preamble header, all columns, rows
    Parser->>DB: Query existing bank_transactions fingerprints & open invoices
    Parser->>DB: Insert bank_statements_batches (status = STAGED)
    Parser-->>UI: Return batch_id, detected_columns, ALL staged rows + raw_extra_columns + duplicate flags
    Note over UI: User edits any cell, adds custom_tags/custom_metadata, toggles duplicates, or clicks "+ Add Manual Row"
    User->>UI: Click "Commit Selected / All Rows"
    UI->>API: POST /api/bank-statements/commit (batch_id + edited/added rows)
    API->>DB: BEGIN IMMEDIATE atomic transaction
    API->>DB: Insert all included rows into bank_transactions
    API->>DB: Update accounts.current_balance
    API->>Recon: Auto-match reconciled invoice_id -> update invoices.paid_amount & status
    API->>DB: Update bank_statements_batches (status = COMMITTED) + agent_runs + audit_logs
    DB-->>API: COMMIT
    API-->>UI: Commit summary (inserted_count, new_balance, reconciled_invoices)
```

### 2.3 FX Conversion Prediction Pipeline & Session Advisory

```mermaid
flowchart TD
    REQ["GET /api/fx/predict?pair=USDINR&amount=25000&horizon=14"] --> CACHE{"fx_rates_cache fresh under 4h and 60+ trading days?"}
    CACHE -->|"Yes"| LOAD["Load 90d series from SQLite"]
    CACHE -->|"No"| API["Fetch 90d range + latest from api.frankfurter.dev"]
    API -->|"HTTP 200"| UPSERT["Upsert fx_rates_cache (FRANKFURTER_ECB / DERIVED_CROSS)"]
    API -->|"Offline / Timeout"| FALLBACK["Seeded Deterministic Fallback Series (FALLBACK_SYNTHETIC)"]
    UPSERT --> LOAD
    FALLBACK --> LOAD
    LOAD --> FEAT["Feature Engineering: Lagged Returns, 5/14/30d EMA Spreads, RSI-14, Vol-14, Weekday Seasonality"]
    FEAT --> RIDGE["StandardScaler + Ridge(alpha=10.0) + 15d Walk-Forward Calibration"]
    RIDGE --> TRAJ["Iterative 14-Day Forecast Trajectory + 90% CI Bands"]
    TRAJ --> OPT["Optimize Best Day + Action (CONVERT_NOW / WAIT_FOR_OPTIMAL_DAY / TRANCHE_SPLIT_50_50)"]
    OPT --> SESS["IST/UTC Liquidity Session Window Advisor & Spread Savings"]
    SESS --> AUDIT["Log agent_runs (FX_PREDICTION) + audit_logs"]
    AUDIT --> RESP["Return JSON Prediction Payload"]
```

### 2.4 Scanned Multi-Page Invoice OCR Pipeline

```mermaid
flowchart LR
    PDF["Uploaded PDF / Sample PDF"] --> RENDER["pypdfium2: Inspect embedded text per page"]
    RENDER -->|"Embedded text >= 80 chars"| TEXT["Use Embedded Text"]
    RENDER -->|"Embedded text < 80 chars (Scanned)"| IMG["Render page at 200 DPI (scale=2.0)"]
    IMG --> RAPID["RapidOCR (ONNX Runtime)"]
    RAPID -->|"Mean conf >= 0.55 and >= 10 tokens"| PARSE["Normalize Fields"]
    RAPID -->|"Low confidence or sparse tokens"| TESS["Fallback: pytesseract (eng)"]
    TESS --> PARSE
    PARSE --> RULES["Classify doc_type, detect currency, convert Buddhist Era dates (-543), normalize CR/negative signs, extract line items"]
    RULES --> SAVE["Persist to SQLite invoices + agent_runs + audit_logs"]
```

---

## 3. Repository & Directory Structure

Target workspace root: `/home/navaneeth/Desktop/CFO/sme-digital-cfo/`

```text
sme-digital-cfo/
├── sample_data/
│   └── client_invoices/                 # 7 real multi-country scanned PDFs (GBP, PHP, THB, USD)
├── docs/
│   ├── ARCHITECTURE.md                  # This specification
│   ├── DESIGN_SYSTEM.md                 # Visual tokens, layout & component specs
│   └── TEST_PLAN.md                     # Detailed QA matrix, pytest & E2E verification cases
├── backend/
│   ├── requirements.txt
│   ├── main.py                          # FastAPI app, CORS, lifespan (DB init + seed + OCR warmup)
│   ├── config.py                        # Settings, paths, supported currencies, cache TTLs
│   ├── db.py                            # SQLite3 WAL connection manager, DDL executor, atomic tx helper
│   ├── models.py                        # Canonical Pydantic v2 DTOs, enums, API contracts
│   ├── seed.py                          # Idempotent pilot MSME & Bank RM synthetic dataset seeder
│   ├── routers/
│   │   ├── __init__.py
│   │   ├── auth_governance.py           # /api/governance/* & health
│   │   ├── cockpit.py                   # /api/cockpit/*, /api/ar-ap/*, /api/insights/*
│   │   ├── forecast.py                  # /api/forecast/*
│   │   ├── bank_statements.py           # /api/accounts, /api/bank-statements/*, /api/transactions/*
│   │   ├── invoices.py                  # /api/invoices/*
│   │   ├── fx.py                        # /api/fx/*
│   │   ├── working_capital.py           # /api/working-capital/*
│   │   └── rm_workspace.py              # /api/rm/*
│   ├── services/
│   │   ├── __init__.py
│   │   ├── governance_service.py        # RBAC dependency guards, consent checks, agent_runs & audit_logs
│   │   ├── statement_parser.py          # Universal CSV/TSV/XLSX/XLS/PDF parser & dedup detector
│   │   ├── reconciliation_service.py    # Invoice matching, atomic commit & account balance updates
│   │   ├── ocr_service.py               # pypdfium2 + RapidOCR + pytesseract + BE date/CR note parser
│   │   ├── fx_service.py                # Frankfurter client, SQLite cache, fallback, Ridge predictor, sessions
│   │   ├── forecast_service.py          # 30-day & 180-day cash-flow engine with confidence bands
│   │   └── insights_service.py          # Margins, cost drivers, anomalies, AR/AP ageing, WC gap sizing
│   └── tests/
│       ├── conftest.py
│       ├── test_bank_statements.py
│       ├── test_fx_prediction.py
│       ├── test_invoices_ocr.py
│       ├── test_forecast_and_cockpit.py
│       └── test_governance_and_rm.py
└── frontend/
    ├── package.json
    ├── vite.config.ts                   # Proxies /api -> http://127.0.0.1:8000
    ├── tsconfig.json
    ├── index.html
    └── src/
        ├── types/
        │   └── index.ts                 # 1:1 TypeScript mirror of backend/models.py
        ├── api/
        │   ├── client.ts                # Fetch wrapper injecting X-Actor-Role / X-Actor-Id / X-Client-Id
        │   ├── cockpit.ts
        │   ├── statements.ts
        │   ├── invoices.ts
        │   ├── forecast.ts
        │   ├── fx.ts
        │   ├── workingCapital.ts
        │   ├── rm.ts
        │   └── governance.ts
        ├── components/                  # AppShell, RoleSwitcher, KpiCard, StagingGrid, TrajectoryChart, etc.
        └── pages/
            ├── CockpitPage.tsx
            ├── BankStatementsPage.tsx
            ├── ForecastPage.tsx
            ├── ReceivablesPayablesPage.tsx
            ├── InvoicesPage.tsx
            ├── FxStudioPage.tsx
            ├── InsightsWorkingCapitalPage.tsx
            ├── RmWorkspacePage.tsx
            └── GovernancePage.tsx
```

### Runtime Environment Compatibility
Validated system runtime dependencies:
- **Backend**: Python 3.12+, `fastapi`, `uvicorn`, `pydantic`, `sqlite3` (stdlib), `pandas`, `openpyxl`, `scikit-learn`, `numpy`, `scipy`, `httpx`, `pypdfium2`, `rapidocr_onnxruntime`, `pytesseract`, `Pillow`, `python-multipart`. (Legacy `.xls` files handled via `xlrd` if present, with automatic HTML/XML/CSV disguised-`.xls` parser fallback common to Indian banks.)
- **Frontend**: Node 22+, React 18/19, TypeScript, Vite, Tailwind CSS, Recharts (or SVG/Canvas charts), Lucide Icons.

---

## 4. Database Architecture & Exact SQLite DDL

### 4.1 SQLite Engine Configuration (`backend/db.py`)
Every connection executes:
```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;
```
- **Multi-table writes** (such as statement commit, invoice reconciliation, consent revocation, and referral approval) MUST execute inside a single `BEGIN IMMEDIATE ... COMMIT` context manager, rolling back cleanly on any exception.
- **Tenant Isolation**: Every table carrying business records includes `client_id` and every repository query binds `client_id = ?` via parameterized SQL—no string interpolation.

### 4.2 Complete SQLite DDL (11 Tables)

```sql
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
-- Defined before bank_transactions so bank_transactions.matched_invoice_id FK resolves cleanly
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
    business_name          TEXT NOT NULL,
    industry               TEXT NOT NULL,
    gstin                  TEXT,
    annual_turnover_inr    REAL NOT NULL,
    primary_rm_id          TEXT NOT NULL,
    primary_rm_name        TEXT NOT NULL,
    relationship_tier      TEXT NOT NULL CHECK (relationship_tier IN ('EMERGING_MSME', 'GROWTH_MSME', 'MID_CORPORATE')),
    base_currency          TEXT NOT NULL DEFAULT 'INR',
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
```

---

## 5. Canonical Shared Contracts (Pydantic v2 & TypeScript Alignment)

All API payloads strictly share field names, enum literals, and ISO-8601 date/timestamp conventions (`YYYY-MM-DD` for dates, `YYYY-MM-DDTHH:MM:SSZ` UTC timestamps).

### 5.1 Shared Enums & Error Envelope

| Enum | Allowed Values |
| :--- | :--- |
| `ActorRole` | `MSME_OWNER`, `MSME_FINANCE`, `BANK_RM`, `AUDITOR`, `SYSTEM` |
| `SupportedCurrency` | `USD`, `EUR`, `GBP`, `SGD`, `HKD`, `THB`, `PHP`, `INR` |
| `TransactionDirection` | `credit`, `debit` |
| `TransactionCategory` | `REVENUE_SALES`, `EXPORT_RECEIPT`, `SUPPLIER_PAYMENT`, `PAYROLL`, `RENT_UTILITIES`, `TAX_GST`, `LOGISTICS_FREIGHT`, `BANK_CHARGES`, `FX_CONVERSION`, `LOAN_EMI`, `CAPEX`, `OTHER_UNCATEGORIZED` |
| `InvoiceDocType` | `PO_INVOICE`, `NON_PO_INVOICE`, `CREDIT_NOTE`, `DEBIT_NOTE` |
| `InvoiceDirection` | `RECEIVABLE`, `PAYABLE` |
| `InvoiceStatus` | `OPEN`, `PARTIALLY_PAID`, `PAID`, `OVERDUE`, `APPLIED_CREDIT`, `DISPUTED` |
| `FxActionRecommendation` | `CONVERT_NOW`, `WAIT_FOR_OPTIMAL_DAY`, `TRANCHE_SPLIT_50_50` |
| `FxDirection` | `UP`, `DOWN`, `FLAT` |
| `ConsentScope` | `SUMMARY_KPI`, `CASHFLOW_FORECAST`, `WORKING_CAPITAL_SIGNAL`, `FX_EXPOSURE_SUMMARY`, `RAW_TRANSACTIONS`, `RAW_INVOICES` |
| `ReferralStatus` | `DRAFT_SUGGESTION`, `MSME_APPROVED`, `SENT_TO_RM`, `RM_IN_PROGRESS`, `DECLINED_BY_MSME`, `BANK_SANCTIONED`, `BANK_CLOSED` |

#### Standard Error Response (`ErrorResponse`)
```json
{
  "error": {
    "code": "CONSENT_REVOKED",
    "message": "Active consent with scope SUMMARY_KPI is required for BANK_RM access to msme_acme_exports.",
    "details": {
      "client_id": "msme_acme_exports",
      "required_scope": "SUMMARY_KPI"
    },
    "request_id": "req_9a81f2c3"
  }
}
```

### 5.2 Key TypeScript Interfaces (`frontend/src/types/index.ts`)
Must mirror `backend/models.py` 1:1:

```typescript
export type ActorRole = 'MSME_OWNER' | 'MSME_FINANCE' | 'BANK_RM' | 'AUDITOR' | 'SYSTEM';
export type SupportedCurrency = 'USD' | 'EUR' | 'GBP' | 'SGD' | 'HKD' | 'THB' | 'PHP' | 'INR';
export type TransactionDirection = 'credit' | 'debit';
export type InvoiceDocType = 'PO_INVOICE' | 'NON_PO_INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
export type FxActionRecommendation = 'CONVERT_NOW' | 'WAIT_FOR_OPTIMAL_DAY' | 'TRANCHE_SPLIT_50_50';

export interface StagedTransactionRow {
  staging_row_id: string;
  source_row_index: number | null;
  is_user_added: boolean;
  selected: boolean;
  row_kind: 'TRANSACTION' | 'SUMMARY';
  txn_date: string;
  value_date: string | null;
  description: string;
  counterparty: string | null;
  reference_no: string | null;
  direction: TransactionDirection;
  amount: number;
  currency: SupportedCurrency;
  fx_rate_to_inr: number;
  amount_inr: number;
  running_balance: number | null;
  category: string;
  matched_invoice_id: string | null;
  matched_invoice_number: string | null;
  match_confidence: number | null;
  is_potential_duplicate: boolean;
  duplicate_of_txn_id: string | null;
  duplicate_reason: string | null;
  raw_extra_columns: Record<string, string | number | boolean | null>;
  custom_tags: string[];
  custom_metadata: Record<string, string | number | boolean | null>;
  validation_warnings: string[];
}

export interface StatementParseResponse {
  batch_id: string;
  client_id: string;
  account_id: string;
  filename: string;
  file_format: 'CSV' | 'TSV' | 'XLSX' | 'XLS' | 'PDF_TEXT' | 'PDF_OCR' | 'SAMPLE_GENERATED';
  detected_columns: string[];
  total_rows_parsed: number;
  potential_duplicates_count: number;
  warnings: string[];
  rows: StagedTransactionRow[];
}

export interface StatementCommitRequest {
  batch_id: string;
  client_id: string;
  account_id: string;
  rows: StagedTransactionRow[];
  apply_auto_reconcile: boolean;
}

export interface FxHoldingItem {
  id: string;
  currency: SupportedCurrency;
  held_amount: number;
  holding_type: 'EEFC_OR_TREASURY' | 'RECEIVABLE_POOL' | 'MANUAL_RESERVE';
  avg_cost_rate_inr: number | null;
  target_conversion_rate: number | null;
  open_receivables_amount: number;
  open_payables_amount: number;
  net_exposure_amount: number;
  spot_rate_to_base: number;
  spot_value_base: number;
  unrealized_pnl_base: number | null;
  notes: string | null;
  updated_at: string;
}

export interface FxTrajectoryPoint {
  date: string;
  predicted_rate: number;
  lower_band: number;
  upper_band: number;
  expected_converted_amount: number;
  delta_vs_today_amount: number;
  expected_converted_inr: number;
  delta_vs_today_inr: number;
}

export interface FxSessionWindow {
  window_id: string;
  label: string;
  ist_range: string;
  utc_range: string;
  liquidity_grade: 'PEAK' | 'HIGH' | 'MODERATE' | 'LOW_OFF_HOURS';
  typical_spread_bps: number;
  is_open_now: boolean;
  advisory_note: string;
}

export interface FxPredictionResponse {
  pair: string;
  source_currency: SupportedCurrency;
  target_currency: SupportedCurrency;
  amount: number;
  intent: 'SELL_FX' | 'BUY_FX';
  horizon_days: number;
  spot_rate: number;
  spot_date: string;
  today_converted_amount: number;
  next_day_prediction: {
    date: string;
    predicted_rate: number;
    lower_band: number;
    upper_band: number;
    direction: 'UP' | 'DOWN' | 'FLAT';
    model_confidence_pct: number;
    expected_delta_bps: number;
    feature_explanations: Array<{ feature: string; impact_bps: number; description: string }>;
  };
  trajectory: FxTrajectoryPoint[];
  best_day_recommendation: {
    best_date: string;
    day_offset: number;
    predicted_rate: number;
    action: FxActionRecommendation;
    expected_gain_amount: number;
    expected_gain_pct: number;
    rationale: string;
  };
  session_advisory: {
    current_ist_time: string;
    recommended_window_id: string;
    recommended_window_label: string;
    estimated_spread_savings_bps: number;
    estimated_spread_savings_amount: number;
    windows: FxSessionWindow[];
  };
  historical_series: Array<{ date: string; rate: number }>;
  model_metadata: {
    algorithm: string;
    model_version: string;
    r2_walk_forward: number;
    directional_accuracy_pct: number;
    mae_bps: number;
    data_source: 'FRANKFURTER_ECB' | 'DERIVED_CROSS' | 'FALLBACK_SYNTHETIC';
    training_points: number;
  };
}
```

---

## 6. Complete REST API Specification

All endpoints accept optional governance context headers:
- `X-Actor-Role`: `MSME_OWNER` (default for local MSME cockpit calls) | `MSME_FINANCE` | `BANK_RM` | `AUDITOR`
- `X-Actor-Id`: string (e.g., `usr_ananya_rao`, `rm_vikram_mehta`)
- `X-Client-Id`: string (defaults to `msme_acme_exports` if omitted on MSME routes)

### 6.1 Health & Cockpit Endpoints

#### `GET /api/health`
- **Role**: Public / Any
- **Response `200 OK`**:
```json
{
  "status": "ok",
  "database": "sqlite_wal_ready",
  "ocr_engines": { "pypdfium2": true, "rapidocr": true, "pytesseract": true },
  "ml_engine": "scikit-learn_ridge_ready",
  "fx_feed_mode": "FRANKFURTER_ECB"
}
```

#### `GET /api/cockpit/summary?client_id=msme_acme_exports&base=INR`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`, `AUDITOR`
- **Response `200 OK`**:
```json
{
  "client_id": "msme_acme_exports",
  "business_name": "Acme Agro Exports Pvt Ltd",
  "base_currency": "INR",
  "total_cash_balance_inr": 1485200.0,
  "available_od_headroom_inr": 1000000.0,
  "accounts": [
    {
      "id": "acc_hdfc_001",
      "bank_name": "HDFC Bank",
      "account_number_masked": "XXXX4821",
      "account_type": "CURRENT",
      "currency": "INR",
      "current_balance": 1250000.0,
      "balance_inr": 1250000.0,
      "is_primary": true
    }
  ],
  "period_30d": {
    "inflows_inr": 2145000.0,
    "outflows_inr": 1890000.0,
    "net_cashflow_inr": 255000.0,
    "transaction_count": 48
  },
  "forecast_30d_alert": {
    "has_shortfall": true,
    "shortfall_date": "2027-01-01",
    "projected_gap_inr": 312400.0,
    "confidence_pct": 81.5
  },
  "open_receivables_inr": 1640000.0,
  "open_payables_inr": 1125000.0,
  "fx_holdings_total_inr": 4369950.0,
  "primary_bank_share_pct": 78.4,
  "recent_anomalies_count": 2,
  "top_recommendations": [
    "Collect overdue INR 420,000 invoice INV-2026-089 to eliminate Day-30 cash gap.",
    "Stage 50% of USD 25,000 conversion during India Onshore Peak (09:30-16:30 IST) to save ~18 bps."
  ]
}
```

#### `GET /api/ar-ap/ageing?client_id=msme_acme_exports&direction=ALL`
- **Query Params**: `direction`: `ALL` | `RECEIVABLE` | `PAYABLE`
- **Response `200 OK`**:
```json
{
  "client_id": "msme_acme_exports",
  "as_of_date": "2026-12-02",
  "receivables_buckets": {
    "current_0_30": 920000.0,
    "days_31_60": 480000.0,
    "days_61_90": 150000.0,
    "days_90_plus": 90000.0,
    "total": 1640000.0
  },
  "payables_buckets": {
    "current_0_30": 845000.0,
    "days_31_60": 210000.0,
    "days_61_90": 70000.0,
    "days_90_plus": 0.0,
    "total": 1125000.0
  },
  "priority_queue": [
    {
      "invoice_id": "inv_001",
      "invoice_number": "INV-2026-089",
      "direction": "RECEIVABLE",
      "counterparty_name": "UPL Europe Ltd",
      "currency": "USD",
      "outstanding_amount": 4540.0,
      "outstanding_inr": 419941.0,
      "due_date": "2026-11-10",
      "days_overdue": 22,
      "priority_action": "SEND_PAYMENT_REMINDER"
    }
  ]
}
```

#### `GET /api/insights/business?client_id=msme_acme_exports&days=90`
- **Response `200 OK`**:
```json
{
  "client_id": "msme_acme_exports",
  "window_days": 90,
  "revenue_total_inr": 6420000.0,
  "expense_total_inr": 5180000.0,
  "operating_margin_pct": 19.31,
  "monthly_trends": [
    { "month": "2026-10", "revenue_inr": 2100000.0, "expense_inr": 1720000.0, "margin_pct": 18.1 }
  ],
  "top_cost_drivers": [
    { "category": "SUPPLIER_PAYMENT", "amount_inr": 2840000.0, "share_pct": 54.8 },
    { "category": "LOGISTICS_FREIGHT", "amount_inr": 760000.0, "share_pct": 14.7 }
  ],
  "anomalies": [
    {
      "id": "anom_txn_992",
      "txn_date": "2026-11-24",
      "description": "WTS INTL FREIGHT SURCHARGE",
      "category": "LOGISTICS_FREIGHT",
      "amount_inr": 285000.0,
      "z_score": 2.74,
      "baseline_median_inr": 82000.0,
      "explanation": "Outflow is 3.48x the 60-day category median (Z = 2.74)."
    }
  ]
}
```

---

### 6.2 Cash-Flow Forecasting Endpoint

#### `GET /api/forecast/cashflow?client_id=msme_acme_exports&horizon=30`
- **Query Params**: `horizon` in `{30, 180}` (default `30`)
- **Response `200 OK`**:
```json
{
  "client_id": "msme_acme_exports",
  "horizon_days": 30,
  "generated_at": "2026-12-02T09:30:00Z",
  "current_balance_inr": 1485200.0,
  "min_projected_balance_inr": -312400.0,
  "shortfall_detected": true,
  "shortfall_date": "2027-01-01",
  "max_gap_inr": 312400.0,
  "confidence_pct": 81.5,
  "points": [
    {
      "date": "2026-12-03",
      "projected_inflow_inr": 85000.0,
      "projected_outflow_inr": 62000.0,
      "projected_balance_inr": 1508200.0,
      "lower_band_inr": 1462000.0,
      "upper_band_inr": 1554400.0,
      "shortfall_flag": false
    }
  ],
  "assumptions": [
    "Open receivables (INR 1.64M) weighted by historical collection lag (85% within +7d of due date).",
    "Recurring payroll (INR 420,000 on 1st of month) and GST outflow (INR 185,000 on 20th) included.",
    "Non-recurring operating spend modeled via 60-day weekday median with +/- 1.645 sigma bands."
  ],
  "what_if_levers": [
    {
      "lever_id": "collect_overdue_ar",
      "label": "Accelerate top 2 overdue receivables (+INR 480,000 within 10 days)",
      "impact_on_min_balance_inr": 480000.0,
      "eliminates_shortfall": true
    }
  ]
}
```

---

### 6.3 Universal Bank Statement Importer ("Add Everything") & Transactions

#### `GET /api/accounts?client_id=msme_acme_exports`
Returns all `accounts` rows for `client_id`.

#### `POST /api/bank-statements/parse`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Content-Type**: `multipart/form-data`
- **Form Fields**:
  - `file`: Binary file (`.csv`, `.tsv`, `.xlsx`, `.xls`, `.pdf`)
  - `account_id`: string (e.g., `acc_hdfc_001`)
  - `client_id`: string (default `msme_acme_exports`)
  - `default_currency`: `SupportedCurrency` (optional; defaults to account's currency or `INR`)
- **Response `200 OK`**: `StatementParseResponse` (see §5.2):
```json
{
  "batch_id": "batch_9b71c2e4",
  "client_id": "msme_acme_exports",
  "account_id": "acc_hdfc_001",
  "filename": "hdfc_nov_2026_statement.csv",
  "file_format": "CSV",
  "detected_columns": [
    "Txn Date", "Value Date", "Narration", "Chq./Ref.No.", "Debit", "Credit", "Balance", "UTR_Number", "Branch_Code", "Cost_Center"
  ],
  "total_rows_parsed": 12,
  "potential_duplicates_count": 1,
  "warnings": [],
  "rows": [
    {
      "staging_row_id": "stg_0001",
      "source_row_index": 0,
      "is_user_added": false,
      "selected": true,
      "row_kind": "TRANSACTION",
      "txn_date": "2026-11-28",
      "value_date": "2026-11-28",
      "description": "NEFT CR-UPL EUROPE EXPORT SETTLEMENT",
      "counterparty": "UPL EUROPE LTD",
      "reference_no": "UTR2026112800941",
      "direction": "credit",
      "amount": 184.98,
      "currency": "GBP",
      "fx_rate_to_inr": 120.76,
      "amount_inr": 22338.18,
      "running_balance": 1485200.0,
      "category": "EXPORT_RECEIPT",
      "matched_invoice_id": "inv_2030_1262031",
      "matched_invoice_number": "2014118310",
      "match_confidence": 0.96,
      "is_potential_duplicate": false,
      "duplicate_of_txn_id": null,
      "duplicate_reason": null,
      "raw_extra_columns": {
        "UTR_Number": "UTR2026112800941",
        "Branch_Code": "MUM-FORT-04",
        "Cost_Center": "EXPORT-EU"
      },
      "custom_tags": [],
      "custom_metadata": {},
      "validation_warnings": []
    }
  ]
}
```

#### `POST /api/bank-statements/sample`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Request Body**: `{ "client_id": "msme_acme_exports", "account_id": "acc_hdfc_001" }`
- **Behavior**: Generates a 10-row realistic multi-currency sample bank statement (CSV/XLSX containing INR domestic NEFT/UPI/Payroll/GST, USD/EUR/GBP export receipts, 1 invoice-matching receipt, 1 duplicate row flagged `is_potential_duplicate=true`, and extra columns `UTR_Number`, `Branch_Code`, `SWIFT_BIC`, `Cost_Center`, `Remarks`), persists `bank_statements_batches(status='STAGED')`, and returns exact `StatementParseResponse`.

#### `POST /api/bank-statements/commit`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Request Body**: `StatementCommitRequest` (accepts edited staged rows + user-added manual rows + custom tags & `custom_metadata`).
- **Response `200 OK`**:
```json
{
  "batch_id": "batch_9b71c2e4",
  "status": "COMMITTED",
  "committed_count": 13,
  "user_added_count": 1,
  "duplicates_included_count": 1,
  "net_account_delta": 245000.0,
  "updated_account_balance": 1495000.0,
  "reconciled_invoices_count": 2,
  "committed_transaction_ids": ["txn_01...", "txn_02..."],
  "agent_run_id": "run_stmt_8211",
  "audit_log_id": "aud_stmt_4120"
}
```

#### `GET /api/bank-statements/batches?client_id=msme_acme_exports`
Returns batch import history (`id`, `filename`, `file_format`, `status`, `total_rows_parsed`, `committed_rows_count`, `detected_columns`, `created_at`, `committed_at`).

#### `GET /api/transactions?client_id=msme_acme_exports&account_id=&category=&direction=&search=&limit=100&offset=0`
Returns paginated `bank_transactions` including deserialized `raw_extra_columns`, `custom_tags`, and `custom_metadata`.

#### `POST /api/transactions/manual`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Request Body**:
```json
{
  "client_id": "msme_acme_exports",
  "account_id": "acc_hdfc_001",
  "entries": [
    {
      "txn_date": "2026-12-01",
      "description": "Cash petty logistics & customs clearance",
      "counterparty": "BlueDart Express",
      "reference_no": "MAN-2026-1201",
      "direction": "debit",
      "amount": 14500.0,
      "currency": "INR",
      "category": "LOGISTICS_FREIGHT",
      "matched_invoice_id": null,
      "raw_extra_columns": { "Voucher_No": "JV-884" },
      "custom_tags": ["customs", "off-statement"],
      "custom_metadata": { "approved_by": "CFO", "department": "Exports" },
      "notes": "Paid directly via corporate petty cash"
    }
  ]
}
```
- **Response `201 Created`**: `{ "inserted_count": 1, "transactions": [...], "updated_account_balance": 1480500.0, "audit_log_id": "aud_..." }`

---

### 6.4 Invoice Intelligence (OCR + Classification + Reconciliation)

#### `POST /api/invoices/upload`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Content-Type**: `multipart/form-data` (`file`: `.pdf`|`.png`|`.jpg`, `client_id`, optional `direction_hint`: `PAYABLE`|`RECEIVABLE`)
- **Response `201 Created`**: Single `InvoiceRecord` (same schema as items in `/ingest-samples` below).

#### `POST /api/invoices/ingest-samples`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Request Body**: `{ "client_id": "msme_acme_exports", "force": false }`
- **Response `200 OK`**:
```json
{
  "client_id": "msme_acme_exports",
  "processed_count": 7,
  "skipped_existing_count": 0,
  "total_elapsed_ms": 8420,
  "invoices": [
    {
      "id": "inv_2030_1262031",
      "source_filename": "2030_1262031.pdf",
      "doc_type": "PO_INVOICE",
      "direction": "PAYABLE",
      "invoice_number": "2014118310",
      "po_number": "FAOWAYNEHANKINSON",
      "reference_invoice_number": null,
      "counterparty_name": "Screwfix Direct Ltd (Trade UK)",
      "issue_date": "2026-07-03",
      "original_date_raw": "03/07/2026",
      "due_date": "2026-08-31",
      "currency": "GBP",
      "subtotal_amount": 154.14,
      "tax_amount": 30.84,
      "gross_amount": 184.98,
      "signed_amount": 184.98,
      "fx_rate_to_inr": 120.76,
      "signed_amount_inr": 22338.18,
      "paid_amount": 0.0,
      "status": "OVERDUE",
      "page_count": 1,
      "pages_ocr_processed": 1,
      "ocr_engine": "RAPIDOCR",
      "ocr_confidence": 0.91,
      "line_items": [
        { "description": "Standard Rate Materials (VAT 20%)", "quantity": 1, "unit_price": 154.14, "amount": 154.14 }
      ],
      "warnings": []
    }
  ]
}
```

#### `GET /api/invoices?client_id=msme_acme_exports&doc_type=&currency=&status=&direction=&search=`
Returns `{ "total": N, "invoices": [...] }`.

#### `PATCH /api/invoices/{invoice_id}`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Request Body**: Partial human-review edits (`invoice_number`, `doc_type`, `counterparty_name`, `issue_date`, `due_date`, `currency`, `gross_amount`, `status`, `human_reviewed: true`). Recomputes `signed_amount` & `signed_amount_inr` and logs `INVOICE_REVIEW_UPDATE` in `audit_logs`.

#### `POST /api/invoices/{invoice_id}/reconcile`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Request Body**: `{ "client_id": "msme_acme_exports", "transaction_id": "txn_...", "matched_amount": 184.98 }`
- **Response `200 OK`**: Updated `invoice` + updated `transaction` reconciliation status + `audit_log_id`.

---

### 6.5 FX & Currency Intelligence & Conversion Prediction Studio

#### `GET /api/fx/overview?client_id=msme_acme_exports&base=INR`
- **Query Params**: `base` in `SupportedCurrency` (default `INR`)
- **Response `200 OK`**:
```json
{
  "client_id": "msme_acme_exports",
  "base_currency": "INR",
  "as_of_date": "2026-12-01",
  "data_source": "FRANKFURTER_ECB",
  "rates": [
    {
      "pair": "USDINR",
      "currency": "USD",
      "spot_rate": 92.4984,
      "delta_24h_pct": 0.20,
      "delta_7d_pct": 0.41,
      "delta_30d_pct": 1.12,
      "percentile_60d": 84.6,
      "high_60d": 92.98,
      "low_60d": 89.84
    },
    {
      "pair": "EURINR",
      "currency": "EUR",
      "spot_rate": 100.8898,
      "delta_24h_pct": 0.33,
      "delta_7d_pct": -0.18,
      "delta_30d_pct": 0.64,
      "percentile_60d": 72.1,
      "high_60d": 102.10,
      "low_60d": 97.45
    }
  ],
  "holdings": [
    {
      "id": "fxh_usd_01",
      "currency": "USD",
      "held_amount": 25000.0,
      "holding_type": "EEFC_OR_TREASURY",
      "avg_cost_rate_inr": 90.80,
      "target_conversion_rate": 93.00,
      "open_receivables_amount": 12000.0,
      "open_payables_amount": 1630.96,
      "net_exposure_amount": 35369.04,
      "spot_rate_to_base": 92.4984,
      "spot_value_base": 2312460.0,
      "unrealized_pnl_base": 42460.0,
      "notes": "Q4 North America export proceeds",
      "updated_at": "2026-12-02T09:00:00Z"
    }
  ],
  "total_held_value_base": 4369950.0,
  "total_net_exposure_base": 5120400.0
}
```

#### `POST /api/fx/holdings`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- **Request Body** (supports single or batch upsert by `(client_id, currency, holding_type)`):
```json
{
  "client_id": "msme_acme_exports",
  "items": [
    {
      "currency": "USD",
      "held_amount": 25000.0,
      "holding_type": "EEFC_OR_TREASURY",
      "avg_cost_rate_inr": 90.80,
      "target_conversion_rate": 93.00,
      "notes": "EEFC dollar reserve"
    },
    {
      "currency": "EUR",
      "held_amount": 15000.0,
      "holding_type": "EEFC_OR_TREASURY",
      "avg_cost_rate_inr": 99.50,
      "target_conversion_rate": 102.00,
      "notes": "EU buyer receipts"
    }
  ]
}
```
- **Response `200 OK`**: Updated `holdings` list + `total_held_value_base` + `audit_log_id`.

#### `GET /api/fx/predict?pair=USDINR&amount=25000&horizon=14&intent=SELL_FX&client_id=msme_acme_exports`
- **Query Params**:
  - `pair`: 6-char currency pair (`USDINR`, `EURINR`, `GBPINR`, `SGDINR`, `HKDINR`, `THBINR`, `PHPINR`, or any cross pair e.g. `EURUSD`)
  - `amount`: float `> 0` (default `10000`)
  - `horizon`: int `1..30` (default `14`)
  - `intent`: `SELL_FX` | `BUY_FX` (default `SELL_FX`)
- **Response `200 OK`**: Exact `FxPredictionResponse` structure from §5.2.

#### `POST /api/fx/refresh?base=INR`
Refreshes live and 90-day historical quotes from `api.frankfurter.dev` into `fx_rates_cache` and returns sync counts & source status.

---

### 6.6 Working-Capital Gap & Customer-Approved Bank Referrals

#### `GET /api/working-capital/gap?client_id=msme_acme_exports`
Returns computed 30-day & 180-day peak cash gap, eligible receivables collateral, recommended facility (`OVERDRAFT_ENHANCEMENT`, `INVOICE_DISCOUNTING`, `EXPORT_PACKING_CREDIT`, etc.), and active referrals.

#### `GET /api/working-capital/referrals?client_id=msme_acme_exports`
Returns all `working_capital_referrals` for the MSME.

#### `POST /api/working-capital/referrals`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- Creates a `DRAFT_SUGGESTION` referral backed by forecast gap metrics & `agent_runs` (`WC_GAP_ADVISOR`).

#### `POST /api/working-capital/referrals/{referral_id}/approve`
- **Role**: `MSME_OWNER` (explicit owner approval required!)
- **Request Body**: `{ "approved_by": "usr_ananya_rao", "requested_amount_inr": 500000.0, "consent_duration_days": 90 }`
- **Behavior**: Atomically creates/links an `ACTIVE` consent (`WORKING_CAPITAL_SIGNAL` + `SUMMARY_KPI` + `CASHFLOW_FORECAST` scopes), transitions status `DRAFT_SUGGESTION -> SENT_TO_RM`, sets `msme_approved_by`/`msme_approved_at`, and logs `WC_REFERRAL_APPROVE` + `CONSENT_GRANT` to `audit_logs`.

#### `POST /api/working-capital/referrals/{referral_id}/decline`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`
- Transitions status to `DECLINED_BY_MSME` and writes audit log.

---

### 6.7 Bank RM Intelligence Workspace (Strict Consent & RBAC)

#### `GET /api/rm/portfolio?rm_id=rm_vikram_mehta`
- **Role**: **`BANK_RM` or `AUDITOR` ONLY** (`403 FORBIDDEN` + `RM_ACCESS_DENIED` audit entry for `MSME_OWNER` / `MSME_FINANCE`)
- **Consent Behavior**: Lists portfolio clients assigned to `rm_id`. For clients WITH active `BANK_RM` consent (`SUMMARY_KPI`), exposes health score, risk band, liquidity gap alert, primary bank share, and approved referrals. For clients WITHOUT active consent or with `REVOKED` consent, returns `consent_status: "REVOKED" | "MISSING"` with **all financial figures redacted (`null`)**!

#### `GET /api/rm/clients/{client_id}/brief`
- **Role**: **`BANK_RM` or `AUDITOR` ONLY**
- **Consent Gate**: Queries `consents` for `client_id`, `grantee_role='BANK_RM'`, `status='ACTIVE'`, `expires_at > now`, and `SUMMARY_KPI` in `scopes_json`.
  - If missing or revoked: records `audit_logs(action='RM_BRIEF_VIEW', outcome='DENIED')` and returns **`403 Forbidden`** with `code: "CONSENT_REVOKED"` or `"CONSENT_REQUIRED"`.
  - If active: generates/fetches explainable RM brief (health drivers, cash-flow pressure summary, FX hedging conversation angle, approved working-capital referrals, and suggested RM talking points), strictly omitting raw `bank_transactions` and raw `invoices` unless `RAW_TRANSACTIONS` / `RAW_INVOICES` are explicitly present in `scopes_json`. Records `agent_runs(RM_BRIEF_GENERATOR)` + `audit_logs(outcome='SUCCESS')`.

#### `POST /api/rm/clients/{client_id}/actions`
- **Role**: `BANK_RM`
- **Request Body**: `{ "referral_id": "ref_01", "new_status": "RM_IN_PROGRESS", "rm_notes": "Scheduled call with Ananya for OD limit enhancement." }`
- Updates referral status (`RM_IN_PROGRESS`, `BANK_SANCTIONED`, `BANK_CLOSED`) only if the referral was already `SENT_TO_RM` (customer-approved!) and logs to `audit_logs`.

---

### 6.8 AI Governance, Consent Lifecycle & Audit Trail

#### `GET /api/governance/consents?client_id=msme_acme_exports`
- **Role**: `MSME_OWNER`, `MSME_FINANCE`, `AUDITOR`, `BANK_RM` (read-only on own scope)

#### `POST /api/governance/consents`
- **Role**: `MSME_OWNER` ONLY
- **Request Body**: `{ "client_id": "msme_acme_exports", "grantee_role": "BANK_RM", "purpose": "Portfolio monitoring and working-capital advisory", "scopes": ["SUMMARY_KPI", "CASHFLOW_FORECAST", "WORKING_CAPITAL_SIGNAL", "FX_EXPOSURE_SUMMARY"], "duration_days": 90 }`
- **Response `201 Created`**: Active `ConsentRecord` + `audit_log_id`.

#### `POST /api/governance/consents/{consent_id}/revoke`
- **Role**: `MSME_OWNER` ONLY
- **Request Body**: `{ "reason": "Temporarily pausing RM data sharing during audit" }`
- **Behavior**: Synchronously marks `status = 'REVOKED'`, `revoked_at = utcnow()`, writes `CONSENT_REVOKE` to `audit_logs`. Any subsequent `/api/rm/clients/{client_id}/brief` fails immediately with `403`.

#### `GET /api/governance/agent-runs?client_id=msme_acme_exports&agent_type=&limit=50`
Returns AI/ML execution log with `model_name`, `model_version`, `consent_id`, `confidence_score`, `explanation`, `human_review_status`, `latency_ms`.

#### `GET /api/governance/audit-logs?client_id=msme_acme_exports&actor_role=&outcome=&limit=100`
Returns chronological append-only `audit_logs`.

---

## 7. Subsystem Design Deep-Dives

### 7.1 Subsystem A: Universal Bank Statement Importer ("Add Everything")

#### Supported Formats & Parsing Pipeline (`backend/services/statement_parser.py`)
1. **CSV / TSV (`CSV`, `TSV`)**:
   - Auto-detect encoding (`utf-8-sig`, `utf-8`, `cp1252`, `latin-1`) and delimiter (`\t`, `,`, `;`, `|`) via `csv.Sniffer` + header scoring.
   - **Preamble Header Scanner**: Indian bank statements (HDFC, ICICI, SBI, Axis, Kotak) frequently include 3–18 metadata rows (Account No, Customer Name, Address, Date Range) above the real column header. Scan the first 40 rows and select the row with maximum canonical header keyword hits (`date`, `narration`, `description`, `particulars`, `debit`, `credit`, `withdrawal`, `deposit`, `amount`, `balance`, `ref`, `utr`, `chq`).
2. **XLSX / XLS (`XLSX`, `XLS`)**:
   - `.xlsx`: Read with `openpyxl` (`data_only=True`), iterate non-empty sheets, apply the same preamble header scanner.
   - `.xls`: Attempt `pandas.read_excel(..., engine='xlrd')` if `xlrd` is installed; if legacy bank `.xls` is actually HTML table or SpreadsheetML XML (very common in Indian netbanking exports), parse `<table><tr><td>` / XML `<Row><Cell>` deterministically as fallback!
3. **PDF Statements (`PDF_TEXT` / `PDF_OCR`)**:
   - Extract per-page text via `pypdfium2` `page.get_textpage()`.
   - If total extracted characters across pages `< 80 * page_count`, classify as `PDF_OCR` and render each page at `scale=2.0` through `RapidOCR` (with `pytesseract` fallback), preserving bounding boxes `(x_min, y_center, text)`.
   - Reconstruct tabular rows by clustering text boxes whose `y_center` falls within `±8px`, sorting left-to-right by `x_min`, and aligning columns by detected header X-intervals (or regex date-anchored row grouping for multi-line narrations).

#### Column Mapping & "Add Everything" Preservation Rules
- **Canonical Alias Dictionary** (case-insensitive substring/token matching):
  - `txn_date`: `['txn date', 'transaction date', 'date', 'posting date', 'tran date']`
  - `value_date`: `['value date', 'val dt', 'value dt']`
  - `description`: `['narration', 'description', 'particulars', 'transaction details', 'remarks', 'memo']`
  - `reference_no`: `['chq', 'ref', 'utr', 'reference', 'cheque', 'txn id']`
  - `debit`: `['debit', 'withdrawal', 'dr amount', 'paid out', 'outflow']`
  - `credit`: `['credit', 'deposit', 'cr amount', 'paid in', 'inflow']`
  - `amount`: `['amount', 'txn amount', 'transaction amount']`
  - `dr_cr`: `['dr/cr', 'type', 'd/c', 'cr/dr']`
  - `currency`: `['currency', 'ccy', 'curr']`
  - `balance`: `['balance', 'closing balance', 'running balance', 'avail bal']`
- **Zero Column Loss**: Every column header in `detected_columns` NOT consumed by a primary canonical field is stored verbatim in `row.raw_extra_columns[col_name] = raw_val` (and even secondary narration/balance columns can be echoed if unmapped).
- **Zero Row Loss**:
  - Opening/Closing/Brought-Forward lines are NOT discarded: they are tagged `row_kind = 'SUMMARY'`, `selected = false` by default (can still be checked by the user), with `validation_warnings = ['Summary/Balance row detected']`.
  - Transaction rows with imperfect dates or missing amounts are tagged `row_kind = 'TRANSACTION'`, `selected = true`, with explicit `validation_warnings` so the user fixes or imports them directly in the staging grid.
- **Duplicate Detection (Non-Dropping)**:
  - Fingerprint: `sha256(f"{client_id}|{account_id}|{txn_date}|{amount:.2f}|{direction}|{norm_desc[:64]}")[:24]`
  - If matching `dedup_fingerprint` OR matching non-empty `(account_id, reference_no, amount)` exists in `bank_transactions` (or earlier in the same file):
    - Set `is_potential_duplicate = true`, `duplicate_of_txn_id = existing_id`, `duplicate_reason = "Matches existing transaction on date, amount, and narration/ref"`.
    - **NEVER drop the row**: keep it visible in `rows`, default `selected = true` (with amber duplicate badge in UI so the user explicitly keeps or unchecks it).
- **Auto-Category & Invoice Match Inference**:
  - Keyword rules map narrations (e.g., `SWIFT`/`EXPORT`/`EEFC` -> `EXPORT_RECEIPT`, `SALARY`/`PAYROLL` -> `PAYROLL`, `GST`/`TDS`/`CHALLAN` -> `TAX_GST`, `FREIGHT`/`CARGO`/`DHL`/`WTS` -> `LOGISTICS_FREIGHT`, `BANK CHG`/`FEE` -> `BANK_CHARGES`).
  - Compare `(amount, currency)` (within `1%` tolerance or exact INR equivalent) + fuzzy token overlap against open `invoices` to populate `matched_invoice_id`, `matched_invoice_number`, and `match_confidence`.

---

### 7.2 Subsystem B: FX & Currency Intelligence & Conversion Prediction Studio

#### Currency Universe & Pair Convention
- **Supported Foreign Currencies**: `USD`, `EUR`, `GBP`, `SGD`, `HKD`, `THB`, `PHP`
- **Configurable Target Base Currency**: Default `INR` (any currency in the 8-currency set can be selected as `base`).
- **Quote Direction Convention**: For pair `{SRC}{TGT}` (e.g., `USDINR`), `rate` = units of `TGT` received per `1` unit of `SRC` (`1 USD = 92.4984 INR`). Thus higher rate = stronger `SRC`, higher converted `INR` proceeds when selling `SRC`.

#### Live + 90-Day Ingestion & Offline Fallback (`backend/services/fx_service.py`)
1. **Primary Live Source (Frankfurter ECB API)**:
   - Fetch 90 calendar days in a single batch HTTP call (`httpx`, timeout `4.0s`):
     `GET https://api.frankfurter.dev/v1/{start_date}..{end_date}?base=INR&symbols=USD,EUR,GBP,SGD,HKD,THB,PHP`
   - Fetch latest quote:
     `GET https://api.frankfurter.dev/v1/latest?base=INR&symbols=USD,EUR,GBP,SGD,HKD,THB,PHP`
   - For each date `d` and currency `c`: store `rate(c -> INR) = 1.0 / rates[d][c]` in `fx_rates_cache` (`source = 'FRANKFURTER_ECB'`).
   - Any cross-pair `(A, B)` where `B != INR` is computed cleanly on demand: `rate(A -> B) = rate(A -> INR) / rate(B -> INR)` (`source = 'DERIVED_CROSS'`).
2. **Cache Policy**: If `fx_rates_cache` has `>= 55` daily points within the last 90 days AND latest `fetched_at` is `< 4 hours` old, serve directly from SQLite (`0 ms` external latency).
3. **Deterministic Fallback Series**: If offline / timeout / API error, generate a seeded 90-day Ornstein-Uhlenbeck mean-reverting series anchored to calibrated spot benchmarks (`USDINR=92.50`, `EURINR=100.89`, `GBPINR=120.76`, `SGDINR=71.63`, `HKDINR=11.80`, `THBINR=2.73`, `PHPINR=1.45`) and store with `source = 'FALLBACK_SYNTHETIC'`.

#### Quantitative ML Forecast Engine (`scikit-learn` Ridge Regression)
Given historical daily closing series `r_0, r_1, ..., r_{N-1}` (`N >= 50` business days):
1. **Feature Vector `x_t` (13 features)** computed strictly backward-looking from index `t`:
   - Lagged 1-day log returns: `ret_1(t)`, `ret_1(t-1)`, `ret_1(t-2)`, `ret_1(t-3)`, `ret_1(t-5)`
   - EMA momentum ratios: `(r_t - EMA_5)/EMA_5`, `(r_t - EMA_14)/EMA_14`, `(r_t - EMA_30)/EMA_30`, `(EMA_5 - EMA_14)/EMA_14`
   - Centered RSI-14: `(RSI_14(t) / 100.0) - 0.5`
   - 14-day rolling return volatility: `vol_14(t)`
   - Day-of-week seasonality: `sin(2 * pi * weekday / 5)`, `cos(2 * pi * weekday / 5)`
2. **Target & Pipeline**:
   - Target `y_t = ln(r_{t+1} / r_t)` (next-trading-day log return).
   - `Pipeline([('scaler', StandardScaler()), ('ridge', Ridge(alpha=10.0))])` trained on `x_t -> y_t`.
3. **Walk-Forward Validation (Last 15 Trading Days)**:
   - Compute expanding-window out-of-sample residuals `e_k`, residual std `sigma_res = max(std(e), 0.5 * vol_14)`, `mae_bps`, `r2_walk_forward`, and `directional_accuracy_pct`.
   - `model_confidence_pct = clamp(50.0 + 0.45 * (directional_accuracy_pct - 50.0) + max(0, r2_walk_forward) * 18.0 - min(vol_14 * 1500, 12.0), 48.0, 92.0)`.
4. **14-Day Iterative Forecast & 90% Confidence Bands**:
   - For `h = 1..horizon` (`default 14` calendar days; non-weekend dates or daily calendar projection advancing weekday seasonality):
     - Predict `ret_hat = clip(model.predict(x_{t+h-1}), -2.5 * vol_14, +2.5 * vol_14)` (prevents runaway compounding).
     - `r_hat(t+h) = r_hat(t+h-1) * exp(ret_hat)`.
     - Update EMAs, lagged returns, RSI-14, and weekday encodings with `r_hat(t+h)`.
     - `lower_band(h) = r_hat(t+h) * exp(-1.645 * sigma_res * sqrt(h))`
     - `upper_band(h) = r_hat(t+h) * exp(+1.645 * sigma_res * sqrt(h))`
   - `next_day_prediction.direction`: `'UP'` if `(r_hat(t+1) - spot)/spot > 0.0005` (`+5 bps`), `'DOWN'` if `< -0.0005` (`-5 bps`), else `'FLAT'`.
   - **Feature Explanations**: Compute `contrib_j = ridge.coef_[j] * scaled_x_today[j]`, convert to bps (`(exp(contrib_j) - 1) * 10000`), and return top 3 drivers by `|impact_bps|`.

#### Best Day & Optimal Action Decision Logic
For `intent == 'SELL_FX'` (MSME holds USD/EUR/GBP and converts to INR):
- Let `best_point = argmax_{h in 1..horizon}(predicted_rate_h)`. (For `BUY_FX`, `argmin`.)
- `upside_bps = ((best_rate - spot_rate) / spot_rate) * 10000` (signed positive when favorable).
- `half_band_bps = ((upper_band_best - lower_band_best) / (2 * spot_rate)) * 10000`.
- **Action Rules**:
  1. `CONVERT_NOW`: `best_day_offset == 1` OR `upside_bps < 15.0` (insufficient expected gain to justify FX variance; lock spot today).
  2. `WAIT_FOR_OPTIMAL_DAY`: `upside_bps >= 35.0` AND `model_confidence_pct >= 62.0` AND `upside_bps >= 0.35 * half_band_bps`.
  3. `TRANCHE_SPLIT_50_50`: Otherwise (moderate `15–35 bps` upside or elevated uncertainty—convert 50% today during peak liquidity and place target limit order for 50% on `best_date`).

#### Best Time-of-Day / Market Session Advisory (IST & UTC)
| Window ID | Market Session | IST Window | UTC Window | Typical Bank Spread | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `INDIA_ONSHORE_CORE` | India Onshore Interbank & RBI Fix | `09:30–16:30 IST` | `04:00–11:00 UTC` | `5–8 bps` | `USDINR`, `EURINR`, `GBPINR` onshore wire / EEFC settlement |
| `LDN_NY_OVERLAP` | London–New York Peak Liquidity | `18:30–22:30 IST` | `13:00–17:00 UTC` | `6–10 bps` (G10 cross) | `EURUSD`, `GBPUSD`, `USD` GIFT City / IBU desks |
| `APAC_MORNING` | Asian Regional Session | `06:30–09:30 IST` | `01:00–04:00 UTC` | `14–22 bps` | `SGD`, `HKD`, `THB`, `PHP` regional settlement |
| `OFF_HOURS_WEEKEND` | Off-Hours & Weekend Defensive Quote | `22:30–06:30 IST` & Sat–Sun | `17:00–01:00 UTC` & Sat–Sun | `45–110 bps` | **Avoid spot execution**; queue limit order for onshore open |

Estimated spread savings are dynamically computed as `(off_hours_spread_bps - recommended_window_spread_bps)` converted into `target_currency` on `amount` (e.g., `~40 bps` savings on `$25,000` vs off-hours retail bank markup!).

---

### 7.3 Subsystem C: Real Multi-Page Invoice OCR Engine (`backend/services/ocr_service.py`)

#### Grounded Calibration Against Real Client Invoices (`sample_data/client_invoices/`)
Inspection of the 7 real PDFs confirms all 7 contain **zero embedded text** (`embedded len = 0`, purely scanned/rasterized images) across 1–12 pages, with real-world international edge cases that the OCR parser MUST handle deterministically:

| Sample File | Pages | Expected `doc_type` | Currency | Key Real Signals Observed | Normalization Rules |
| :--- | :---: | :--- | :---: | :--- | :--- |
| `2030_1262031.pdf` | 1 | `PO_INVOICE` | `GBP` | Screwfix / Trade UK, Inv `2014118310`, PO `FAOWAYNEHANKINSON`, Date `03/07/2026`, Due `31/08/2026`, Net `154.14`, VAT `30.84` (20%), Total `184.98` | UK `DD/MM/YYYY` -> `2026-07-03` / `2026-08-31` |
| `APAC NONPO.pdf` | 8 | `NON_PO_INVOICE` | `PHP` | ORIA AGROTECH INC., `CHARGE INVOICE 6019`, Supplement p2 `P84,245.00 VAT INCLUSIVE` | Multi-page packet; detect `P` / `₱` + Philippines `TIN` -> `PHP` |
| `APAC NonPO2.pdf` | 12 | `NON_PO_INVOICE` | `PHP` | WTS INT'L CARGO SERVICE CORP., `BILLING INVOICE 17739` (`22-May-24`), p2 `DEBIT NOTE DN4443`, `UPL PHILIPPINES INCORPORATED` | Multi-page mixed invoice + debit note supplements; extract primary invoice + note secondary DN in `warnings`/`extracted_fields` |
| `APAC PO.pdf` | 1 | `PO_INVOICE` | `THB` | Q-FAC COMPANY LIMITED, `IVV6908-0047`, Date `25/08/2569`, Customer `ARYS-TH-003`, Subtotal `46,403.00`, VAT 7% `3,248.21`, Total `49,651.21` | **Buddhist Era Year**: `2569 - 543 = 2026` -> `2026-08-25` |
| `APAC PO2.pdf` | 2 | `DEBIT_NOTE` | `THB` | Thai `Debit Note` `A-000013` ref `IV6908157`, Date `25/08/69`, Due `09/09/69`, Total `278,334.11` (p2 Thai Customs Export Decl.) | **2-Digit BE Year**: `'69'` in Thai context -> `2569 - 543 = 2026` -> `2026-08-25`, Due `2026-09-09` |
| `CR NOTE 9481190362.pdf` | 1 | `CREDIT_NOTE` | `USD` | GRAINGER `ORIGINAL CREDIT MEMO 9481190362`, Orig Inv `9474510030`, Date `04/21/2025`, PO `R&M CONSUMA/169766`, Amount `311.40CR` | US `MM/DD/YYYY` -> `2025-04-21`; `CR` suffix -> `gross_amount=311.40`, `signed_amount=-311.40` |
| `CR NOTE B450366.pdf` | 1 | `CREDIT_NOTE` | `USD` | RYAN HERCO `CREDIT MEMO B450366`, Date `6/11/25`, Due `7/11/25`, Sub `$(1,216.18)`, Tax `$(103.38)`, Total `$(1,319.56)` | US `M/D/YY` -> `2025-06-11`; `$(...)` accounting negative -> `gross_amount=1319.56`, `signed_amount=-1319.56` |

#### Multi-Page Latency Optimization & Fallback Strategy
- Render with `pypdfium2` at `scale=2.0` (~144–150 DPI).
- For multi-page packets (`page_count > 4`, such as 8-page and 12-page APAC billing packets), OCR `[0, 1, page_count - 1]` by default (capturing cover invoice + primary supplement + final summary page) while storing total `page_count` and `pages_ocr_processed`—keeping `/api/invoices/ingest-samples` total execution well under 15 seconds while retaining optional `ocr_all_pages=true` support.
- `RapidOCR` singleton initialized once in memory; if a page returns `< 10` tokens or mean score `< 0.55`, invoke `pytesseract.image_to_string(pil_img, lang='eng')` and select the higher-quality text block.
- Idempotency via `file_sha256` on `(client_id, file_sha256)` so repeated `/ingest-samples` calls skip duplicate inserts unless `force=true`.

---

### 7.4 Subsystem D: Cash-Flow Forecasting, AR/AP & Business Insights

1. **Cash-Flow Forecasting (`backend/services/forecast_service.py`)**:
   - **Baseline Components**:
     1. Starting liquid balance across `CURRENT` + `SAVINGS` + `EEFC_FX` accounts (converted to INR).
     2. Scheduled AR collections from open `RECEIVABLE` invoices (incorporating counterparty historical payment lag or `+5d` default slip, capped at 90% probability weight for `60+` days overdue, subtracting `CREDIT_NOTE` offsets).
     3. Scheduled AP obligations from open `PAYABLE` invoices (`due_date`).
     4. Recurring obligations detected from 60–90d `bank_transactions` (Payroll around 1st/last business day, GST/Tax around 20th, Rent around 5th, Loan EMI).
     5. Residual daily baseline net burn/surplus derived from historical weekday median + 90% confidence bands `± 1.645 * residual_std * sqrt(day_index)`.
   - Every forecast run writes an `agent_runs` record (`CASHFLOW_FORECAST`) containing full input/output summary and human-readable assumptions.
2. **AR/AP Ageing & Insights (`backend/services/insights_service.py`)**:
   - Buckets unpaid `OPEN`/`PARTIALLY_PAID`/`OVERDUE` invoices by `(as_of_date - due_date)` days: `0_30` (includes not-yet-due), `31_60`, `61_90`, `90_PLUS`.
   - Business anomaly detector computes robust Z-score `0.6745 * (x - median) / MAD` (falling back to sample std if `MAD == 0`) per expense category across the trailing 90 days; flags transactions where `Z > 2.2` and `amount_inr > 25000`.

---

### 7.5 Subsystem E: Working-Capital Referrals, Bank RM Workspace & Trust Governance

#### Strict RBAC & Consent Enforcement Matrix

| Endpoint Group | `MSME_OWNER` | `MSME_FINANCE` | `BANK_RM` | `AUDITOR` | Consent Gate Required? |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Cockpit / Forecast / AR-AP / Insights | Allow | Allow | **Deny (403)** | Read-Only | No (Own tenant) |
| Bank Statements Parse/Commit & Manual Txns | Allow | Allow | **Deny (403)** | **Deny (403)** | No (Own tenant) |
| Invoices Upload / Ingest / Reconcile | Allow | Allow | **Deny (403)** | Read-Only | No (Own tenant) |
| FX Overview / Holdings / Predict | Allow | Allow | **Deny (403)** | Read-Only | No (Own tenant) |
| Working Capital Gap & Referral Draft | Allow | Allow | **Deny (403)** | Read-Only | No (Own tenant) |
| Referral **Approve** (`-> SENT_TO_RM`) | Allow | **Deny (403)** | **Deny (403)** | **Deny (403)** | **Creates ACTIVE Consent** |
| Consent **Grant / Revoke** | Allow | **Deny (403)** | **Deny (403)** | **Deny (403)** | Self-governed |
| RM Portfolio & RM Client Brief | **Deny (403)** | **Deny (403)** | Allow | Allow | **YES (`BANK_RM` ACTIVE + Scope)** |
| RM Referral Status Update | **Deny (403)** | **Deny (403)** | Allow | **Deny (403)** | **YES (Approved Referral Only)** |
| Governance Audit Logs & Agent Runs | Allow | Allow | Scoped | Allow | Append-only |

- Every `403` denial (whether RBAC role mismatch or missing/revoked consent) writes an immutable `audit_logs` record with `outcome = 'DENIED'` before returning the structured `ErrorResponse`.

---

## 8. Frontend Architecture (`frontend/src/`)

- **Design System Reference**: Full visual tokens, color palette, typography, and view component specs are defined in [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md).
- **Proxy & Client**: `vite.config.ts` proxies `/api/*` to `http://127.0.0.1:8000`. `src/api/client.ts` wraps `fetch` and injects `X-Actor-Role`, `X-Actor-Id`, and `X-Client-Id` from a global React Role/Persona Context so switching between **MSME Digital CFO** (`MSME_OWNER`) and **Bank RM Intelligence** (`BANK_RM`) in the top navigation bar immediately exercises real backend RBAC & consent boundaries!
- **Core Views & Route Map**:
  1. `CockpitPage` (`/`): Consolidated liquidity KPIs, multi-account cards, 30-day cash shortfall banner, AR/AP snapshot, FX holdings summary, and prioritized next actions.
  2. `BankStatementsPage` (`/bank-import`, alias `/statements`): Drag-and-drop CSV/TSV/XLSX/XLS/PDF upload + **"Load Rich Multi-Currency Sample"** + **"Add Manual Row"** modal -> interactive **Staging Grid** showing ALL rows, dynamic `raw_extra_columns` drawer/chips, inline edit for category/amount/currency/tags/custom metadata, duplicate warning badge (never auto-dropped), and atomic **"Commit All Selected"** action + committed ledger explorer.
  3. `ForecastPage` / `CashFlowPage` (`/cash-flow`, with `/forecast`, `/ar-ap`, `/insights` tabs/views): Toggle `30-Day` / `6-Month` area chart with confidence band (`lower_band_inr`..`upper_band_inr`), red shortfall zone markers, assumptions panel, interactive "What-If" collection acceleration toggle, AR/AP ageing stacked bars (`0-30`, `31-60`, `61-90`, `90+`), Z-score anomaly cards, and working-capital gap referral approval workflow.
  4. `InvoicesPage` (`/invoices`): **"Ingest Real Client Invoices (7 PDFs)"** button + drag-drop upload -> filterable register (`PO_INVOICE`, `NON_PO_INVOICE`, `CREDIT_NOTE`, `DEBIT_NOTE`) with Buddhist Era date badge (`25/08/2569 -> 2026-08-25`), credit-memo negative net display, OCR confidence indicator, inline human-review modal, and 1-click transaction reconciliation.
  5. `FxStudioPage` (`/fx-studio`, alias `/fx`):
     - Base currency selector (`INR` default) + live ECB spot rate strip for `USD`, `EUR`, `GBP`, `SGD`, `HKD`, `THB`, `PHP` with 24h/7d/30d % deltas and 60d percentile gauge.
     - Editable **My FX Holdings & Exposures** drawer/table (`USD`, `EUR`, `GBP`, etc. + auto-aggregated open invoices).
     - **Conversion Prediction Simulator** (`Pair`, `Amount`, `Intent: Convert to INR`, `Horizon: 14d`): Next-Day T+1 Prediction card (`UP`/`DOWN`/`FLAT`, CI `[low, high]`, feature explanations), 14-Day Historical + Forecast Trajectory chart with shaded 90% CI band, **Best Day to Convert** hero banner (`CONVERT_NOW` / `WAIT_FOR_OPTIMAL_DAY` / `TRANCHE_SPLIT_50_50` + expected gain in INR), and **Best Time-of-Day Session Advisory** timeline in IST & UTC highlighting India Onshore (`09:30–16:30 IST`), London-NY Overlap (`18:30–22:30 IST`), and Off-Hours spread warning.
  6. `RmWorkspacePage` (`/rm-portfolio`, alias `/rm`): Automatically reflects `BANK_RM` RBAC role & customer consent state—shows prioritized MSME portfolio table, customer-approved referrals queue, and explainable **RM Conversation Brief** (or explicit consent-revoked shield if the MSME revoked consent!).
  7. `GovernancePage` (`/governance`): Interactive **Consent Manager** (grant/revoke scopes in 1 click to immediately verify RM access control), **AI Agent Runs** telemetry table, and **Immutable Audit Log** viewer.

---

## 9. Seed Data Specification (`backend/seed.py`)

Running on startup (idempotently when `accounts` is empty) seeds:
1. **Primary Demo Client (`msme_acme_exports` — "Acme Agro Exports Pvt Ltd")** + 2 additional RM portfolio clients (`msme_zenith_auto`, `msme_coastal_textiles` — one with `ACTIVE` consent, one with `MISSING`/`REVOKED` consent to showcase consent gating!).
2. **Accounts**:
   - `acc_hdfc_001`: HDFC Bank Current (`XXXX4821`, `INR`, `current_balance = 1250000.0`, `od_limit = 1000000.0`, `is_primary = 1`)
   - `acc_icici_eefc`: ICICI Bank EEFC FX (`XXXX9104`, `USD`, `current_balance = 25000.0`, `is_primary = 0`)
   - `acc_sbi_cc`: SBI Cash Credit (`XXXX3310`, `INR`, `current_balance = 235200.0`, `is_primary = 0`)
3. **60 Days of Realistic `bank_transactions`** (~45–60 deterministic transactions spanning payroll, GST, freight, supplier payments, export receipts, plus 2 intentional spend anomalies so Insights & Cash-Flow Forecast have live mathematical signal immediately).
4. **Seeded INR/USD Domestic Operational Invoices** (to illustrate AR/AP ageing & forecast cash gap out of the box—leaving the 7 real scanned PDFs in `sample_data/client_invoices/` to be ingested cleanly via `POST /api/invoices/ingest-samples` with genuine OCR).
5. **Default FX Holdings**: `$25,000 USD`, `€15,000 EUR`, `£4,500 GBP` (`EEFC_OR_TREASURY`).
6. **Initial Consents & Draft Working-Capital Referral**: Active `BANK_RM` consent for `msme_acme_exports` (`SUMMARY_KPI`, `CASHFLOW_FORECAST`, `WORKING_CAPITAL_SIGNAL`, `FX_EXPOSURE_SUMMARY`), plus 1 `DRAFT_SUGGESTION` referral ready for MSME review/approval.

---

## 10. Non-Functional Requirements & Performance Budgets

| Area | Target | Implementation Mechanism |
| :--- | :--- | :--- |
| **API P95 Latency (CRUD / Insights / Forecast)** | `< 200 ms` | SQLite WAL + composite indexes + in-process pandas/numpy vector math |
| **Statement Parse (`/parse`, <= 500 rows)** | `< 1.5 s` | Streaming CSV/openpyxl + indexed fingerprint lookup |
| **FX Forecast (`/fx/predict`)** | `< 350 ms` (cached) / `< 4.0 s` (cold sync) | SQLite 4h cache + single 90d batch call to `api.frankfurter.dev` |
| **Batch OCR (`/invoices/ingest-samples`, 7 PDFs)** | `< 15 s` | Lazy singleton `RapidOCR` + smart multi-page bounding (`[0, 1, last]`) |
| **Data Integrity & Atomicity** | 0 partial commits | `BEGIN IMMEDIATE` transactions + SQLite `CHECK` & `FOREIGN KEY` constraints |
| **Security & Privacy** | Strict tenant & consent isolation | Parameterized SQL + RBAC middleware + synchronous consent check + append-only `audit_logs` |

---

## 11. Test Plan Summary (Full Details in `docs/TEST_PLAN.md`)

1. **Unit & Integration Tests (`pytest` via FastAPI `TestClient` against isolated temp SQLite DB)**:
   - **T1 — Universal Statement Importer ("Add Everything")**: Verify CSV (with Indian bank preamble rows), TSV, XLSX, and PDF parsing; assert 0 rows dropped, `raw_extra_columns` preserved 100%, potential duplicate flagged (not dropped), edited rows + user-added manual row + `custom_tags`/`custom_metadata` committed atomically, account balance updated accurately, and `POST /api/transactions/manual` bulk insert works.
   - **T2 — FX Cache, Fallback & Ridge ML Prediction**: Verify live/mocked Frankfurter ingestion & cross-rate derivation (`EURINR`, `SGDINR`, `USDTHB`), deterministic offline fallback resilience, Ridge prediction trajectory length (`14`), CI ordering (`lower_band <= predicted_rate <= upper_band`), best-day & action enum validity, IST/UTC session window accuracy, and `POST /api/fx/holdings` auto-aggregation.
   - **T3 — Real Client Invoices OCR (`sample_data/client_invoices/`)**: Run real `pypdfium2` + `RapidOCR` over all 7 PDFs (`2030_1262031.pdf`, `APAC NONPO.pdf`, `APAC NonPO2.pdf`, `APAC PO.pdf`, `APAC PO2.pdf`, `CR NOTE 9481190362.pdf`, `CR NOTE B450366.pdf`), verifying `doc_type`, currencies (`GBP`, `PHP`, `THB`, `USD`), Buddhist Era conversion (`25/08/2569` -> `2026-08-25`, `25/08/69` -> `2026-08-25`), credit memo negative `signed_amount`, idempotency on re-ingest, and invoice reconciliation.
   - **T4 — Cash-Flow Forecast, Cockpit & Business Insights**: Verify 30d & 180d horizons, confidence band ordering, shortfall detection, AR/AP ageing sum equality, and Z-score anomaly detection.
   - **T5 — Governance, Consent Revocation & RBAC**: Verify `MSME_OWNER` receives `403` on `/api/rm/*`; `BANK_RM` receives `403` on `/api/bank-statements/commit` and `/api/governance/consents/{id}/revoke`; revoking consent immediately causes `GET /api/rm/clients/{id}/brief` to return `403 CONSENT_REVOKED` and appends an `audit_logs` `DENIED` record; referral approval transitions `DRAFT_SUGGESTION -> SENT_TO_RM` only by `MSME_OWNER`.
2. **Frontend & E2E Verification**:
   - TypeScript strict compile (`tsc --noEmit`) + production Vite bundle (`npm run build`).
   - Live end-to-end flows: Sample Statement Stage -> Edit/Add Manual Row -> Commit -> Cockpit Balance Reflects Change; FX Holdings Update -> 14-Day Prediction Render; Ingest 7 Real Invoices -> Inspect Buddhist Era Date & Credit Note; Revoke Consent -> Switch Role to Bank RM -> Verify Access Shield.
