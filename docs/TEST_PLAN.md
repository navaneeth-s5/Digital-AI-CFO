# SME Digital CFO — Verification & Test Plan

> **Target Architecture**: [ARCHITECTURE.md](./ARCHITECTURE.md)  
> **Scope**: Backend API (`pytest` + `FastAPI TestClient`), ML/OCR Pipelines, Governance/RBAC, & Frontend Build / E2E Flows

---

## 1. Test Environment & Isolation Rules

1. **Database Isolation**: Every `pytest` run MUST set a temporary SQLite path via `tmp_path` (`SME_CFO_DB_PATH`) so tests never mutate the live development `sme_cfo.db`.
2. **External Network Resilience**:
   - FX unit tests mock `httpx` responses for deterministic assertion of Frankfurter parsing, cross-rate calculation, and offline fallback (`FALLBACK_SYNTHETIC`).
   - One optional/live smoke test verifies schema compatibility against `https://api.frankfurter.dev/v1/latest` when online, gracefully handling offline CI environments.
3. **Real OCR Integration**: `test_invoices_ocr.py` executes real `pypdfium2` + `RapidOCR` over the 7 actual PDF files in `/home/navaneeth/Desktop/CFO/sme-digital-cfo/sample_data/client_invoices/`.

---

## 2. Backend Automated Test Matrix (`backend/tests/`)

### 2.1 `test_bank_statements.py` — Universal Bank Statement Importer ("Add Everything")

| Case ID | Test Name | Scenario & Input | Exact Expected Assertions |
| :--- | :--- | :--- | :--- |
| `BS-01` | `test_parse_csv_with_preamble_and_extra_columns` | Upload CSV with 5 bank banner preamble rows, standard columns + extra columns (`UTR_Number`, `Branch_Code`, `Cost_Center`, `Custom_Note`), and 1 opening balance summary row. | HTTP `200`; `detected_columns` includes all extra columns; `total_rows_parsed` equals exact data + summary rows (0 dropped); `raw_extra_columns` retains `UTR_Number`, `Branch_Code`, `Cost_Center`, `Custom_Note` per row; summary row flagged `row_kind == 'SUMMARY'`. |
| `BS-02` | `test_parse_tsv_and_xlsx` | Upload `.tsv` and `.xlsx` (multi-column) bank statements. | Both return HTTP `200` with `file_format` in `('TSV', 'XLSX')`, normalized ISO `txn_date`, positive `amount`, `direction` in `('credit', 'debit')`, and all extra columns preserved. |
| `BS-03` | `test_parse_pdf_statement` | Generate a synthetic tabular bank statement PDF (via `Pillow` + image-PDF or PDF bytes) and upload to `/api/bank-statements/parse`. | HTTP `200`; `file_format` is `'PDF_TEXT'` or `'PDF_OCR'`; rows extracted with dates, descriptions, amounts, and valid `batch_id`. |
| `BS-04` | `test_duplicate_flagged_never_auto_dropped` | Commit a row, then upload a statement containing that exact row plus a new row. | `/parse` returns **both** rows (`total_rows_parsed == 2`); matching row has `is_potential_duplicate == True`, `duplicate_of_txn_id != None`, `selected == True` (NOT dropped). |
| `BS-05` | `test_stage_edit_add_manual_row_and_commit_atomic` | Call `POST /api/bank-statements/sample`; modify 1 staged row's `category` & `custom_tags` & `custom_metadata`; append 1 user-added manual row (`is_user_added=True`); call `POST /api/bank-statements/commit`. | HTTP `200`; `committed_count` matches total included rows; `accounts.current_balance` equals `prior_balance + net_delta`; `bank_transactions` contains `custom_tags`, `custom_metadata`, and `raw_extra_columns` verbatim; `bank_statements_batches.status == 'COMMITTED'`; `agent_runs` and `audit_logs` records created. |
| `BS-06` | `test_manual_bulk_transaction_endpoint` | Call `POST /api/transactions/manual` with 2 off-statement entries (1 `INR`, 1 `USD`) + custom metadata. | HTTP `201`; `inserted_count == 2`; `USD` entry converted via `fx_rate_to_inr`; account balance updated atomically; `audit_logs` entry written. |

### 2.2 `test_fx_prediction.py` — FX & Currency Intelligence & Conversion Studio

| Case ID | Test Name | Scenario & Input | Exact Expected Assertions |
| :--- | :--- | :--- | :--- |
| `FX-01` | `test_fx_overview_all_supported_currencies` | `GET /api/fx/overview?base=INR` | HTTP `200`; `rates` includes all 7 currencies (`USD`, `EUR`, `GBP`, `SGD`, `HKD`, `THB`, `PHP`); all `spot_rate > 0`; `percentile_60d` within `[0, 100]`; `total_held_value_base >= 0`. |
| `FX-02` | `test_fx_holdings_upsert_and_aggregation` | `POST /api/fx/holdings` with `$25,000 USD`, `€15,000 EUR`, `£4,500 GBP` followed by `GET /api/fx/overview`. | Holding balances persisted and auto-aggregated with open receivables/payables; `net_exposure_amount == held_amount + open_receivables_amount - open_payables_amount`. |
| `FX-03` | `test_fx_predict_ridge_trajectory_and_ci` | `GET /api/fx/predict?pair=USDINR&amount=25000&horizon=14&intent=SELL_FX` | HTTP `200`; `len(trajectory) == 14`; `next_day_prediction.direction` in `('UP', 'DOWN', 'FLAT')`; for every point, `lower_band <= predicted_rate <= upper_band`; `len(next_day_prediction.feature_explanations) >= 1`; `best_day_recommendation.action` in `('CONVERT_NOW', 'WAIT_FOR_OPTIMAL_DAY', 'TRANCHE_SPLIT_50_50')`; `model_metadata.algorithm == 'RidgeRegression'`. |
| `FX-04` | `test_fx_session_advisory_ist_utc` | Inspect `session_advisory` on `/api/fx/predict` response. | Contains `INDIA_ONSHORE_CORE` (`09:30–16:30 IST`), `LDN_NY_OVERLAP` (`18:30–22:30 IST`), `APAC_MORNING`, and `OFF_HOURS_WEEKEND`; `estimated_spread_savings_bps > 0`. |
| `FX-05` | `test_fx_offline_fallback_and_cross_pair` | Mock `httpx.get` raising `ConnectError` on cold cache; request `/api/fx/predict?pair=EURUSD&amount=10000&horizon=14`. | No 500 error; `model_metadata.data_source == 'FALLBACK_SYNTHETIC'`; valid 14-day EURUSD prediction returned (`0.8 < spot_rate < 1.4`). |

### 2.3 `test_invoices_ocr.py` — Real Client Invoices OCR (`sample_data/client_invoices/`)

| Case ID | Test Name | Scenario & Input | Exact Expected Assertions |
| :--- | :--- | :--- | :--- |
| `INV-01` | `test_ingest_all_seven_real_sample_pdfs` | Call `POST /api/invoices/ingest-samples` against real `sample_data/client_invoices/`. | HTTP `200`; `processed_count == 7`; all 7 records saved in SQLite `invoices`; `ocr_engine` in `('RAPIDOCR', 'PYTESSERACT')`. |
| `INV-02` | `test_real_invoice_classification_currencies_and_dates` | Inspect extracted records from `INV-01`. | - `2030_1262031.pdf`: `doc_type='PO_INVOICE'`, `currency='GBP'`, `gross_amount` approx `184.98`, `issue_date='2026-07-03'`.<br>- `APAC NONPO.pdf`: `doc_type='NON_PO_INVOICE'`, `currency='PHP'`, `page_count == 8`.<br>- `APAC NonPO2.pdf`: `doc_type='NON_PO_INVOICE'`, `currency='PHP'`, `page_count == 12`.<br>- `APAC PO.pdf`: `doc_type='PO_INVOICE'`, `currency='THB'`, `issue_date == '2026-08-25'` (Buddhist Era `2569 -> 2026`), `gross_amount` approx `49651.21`.<br>- `APAC PO2.pdf`: `doc_type='DEBIT_NOTE'`, `currency='THB'`, `issue_date == '2026-08-25'` (`25/08/69` converted).<br>- `CR NOTE 9481190362.pdf`: `doc_type='CREDIT_NOTE'`, `currency='USD'`, `gross_amount` approx `311.40`, `signed_amount < 0`.<br>- `CR NOTE B450366.pdf`: `doc_type='CREDIT_NOTE'`, `currency='USD'`, `gross_amount` approx `1319.56`, `signed_amount < 0`. |
| `INV-03` | `test_ingest_samples_idempotency` | Call `POST /api/invoices/ingest-samples` twice without `force=true`. | Second call returns `processed_count == 0`, `skipped_existing_count == 7`; total DB invoice count unchanged. |
| `INV-04` | `test_invoice_human_review_and_reconcile` | `PATCH /api/invoices/{id}` then `POST /api/invoices/{id}/reconcile` with matching transaction. | `human_reviewed == 1`, `status == 'PAID'`, `bank_transactions.reconciliation_status == 'MATCHED'`, both logged to `audit_logs`. |

### 2.4 `test_forecast_and_cockpit.py` — Cockpit, Forecasting, Ageing & Insights

| Case ID | Test Name | Scenario & Input | Exact Expected Assertions |
| :--- | :--- | :--- | :--- |
| `FC-01` | `test_cashflow_forecast_30d_and_180d` | `GET /api/forecast/cashflow?horizon=30` and `horizon=180`. | `len(points)` matches `30` (or weekly/daily bounded points for `180`); `lower_band_inr <= projected_balance_inr <= upper_band_inr`; `len(assumptions) >= 2`; `agent_runs` logs `CASHFLOW_FORECAST`. |
| `FC-02` | `test_cockpit_and_arap_ageing_consistency` | `GET /api/cockpit/summary` and `GET /api/ar-ap/ageing`. | Sum of `receivables_buckets` equals `receivables_buckets.total`; `total_cash_balance_inr` equals sum of account balances converted to INR. |
| `FC-03` | `test_business_insights_anomaly_detection` | `GET /api/insights/business?days=90` | Returns `operating_margin_pct`, `top_cost_drivers`, and flags seeded/imported high-Z-score outflows with `z_score > 2.2` and plain-English `explanation`. |

### 2.5 `test_governance_and_rm.py` — Strict RBAC, Consent Revocation & Referrals

| Case ID | Test Name | Scenario & Input | Exact Expected Assertions |
| :--- | :--- | :--- | :--- |
| `GOV-01` | `test_rbac_blocks_cross_role_access` | `MSME_OWNER` calls `GET /api/rm/portfolio`; `BANK_RM` calls `POST /api/bank-statements/commit` and `POST /api/governance/consents/{id}/revoke`. | All return HTTP `403 Forbidden` with `ErrorResponse`; each denial appends a row in `audit_logs` with `outcome == 'DENIED'`. |
| `GOV-02` | `test_consent_revocation_immediately_blocks_rm_brief` | `BANK_RM` fetches `/api/rm/clients/msme_acme_exports/brief` (`200 OK`); `MSME_OWNER` calls `POST /api/governance/consents/{id}/revoke`; `BANK_RM` re-fetches brief. | Second RM fetch immediately returns HTTP `403` with `code == 'CONSENT_REVOKED'`; `/api/rm/portfolio` redacts financial figures for that client; `audit_logs` records both `CONSENT_REVOKE` and `RM_BRIEF_VIEW (DENIED)`. |
| `GOV-03` | `test_working_capital_referral_requires_msme_approval` | `MSME_FINANCE` attempts `POST /api/working-capital/referrals/{id}/approve` (`403`); `MSME_OWNER` approves (`200`); `BANK_RM` updates referral status to `RM_IN_PROGRESS`. | Only `MSME_OWNER` approval succeeds, transitions `DRAFT_SUGGESTION -> SENT_TO_RM`, creates active `WORKING_CAPITAL_SIGNAL` consent, and allows subsequent RM workflow update. |

---

## 3. Frontend Build & End-to-End Verification Checklist

1. **Static & Type Safety Gate**:
   - `cd frontend && npx tsc --noEmit` -> 0 TypeScript errors.
   - `cd frontend && npm run build` -> Vite production bundle compiles cleanly with 0 warnings/errors.
2. **Live Full-Stack E2E Smoke Flows (Backend + Vite Dev/Preview + Real Browser / Playwright or API+DOM verify)**:
   - **Flow 1 (Add Everything Bank Import)**: Navigate to `/bank-import` -> Click **Load Sample Statement** -> Verify extra columns (`UTR_Number`, `Branch_Code`, `Cost_Center`), duplicate warning badge, and all rows visible -> Edit category + add tag -> Click **+ Add Manual Row** -> Click **Commit All** -> Confirm Cockpit balance increases and ledger displays new rows.
   - **Flow 2 (FX Prediction Studio)**: Navigate to `/fx-studio` -> Update USD/EUR holdings -> Select `USDINR`, `$25,000`, `14 days` -> Verify Next-Day card, 14-day trajectory chart with CI band, Best Day banner, and IST/UTC Session Advisory table render with non-empty numbers.
   - **Flow 3 (Real Invoice OCR)**: Navigate to `/invoices` -> Click **Ingest 7 Sample Client Invoices** -> Verify all 7 appear with `2026-08-25` Buddhist Era conversion on `APAC PO.pdf` & `APAC PO2.pdf`, negative net on both US credit notes, and UK GBP Screwfix totals.
   - **Flow 4 (Consent Separation)**: Navigate to `/governance` -> Revoke `BANK_RM` consent -> Switch top-bar role switcher to **Bank RM** -> Navigate to `/rm-portfolio` -> Confirm RM brief is blocked with clear Consent Revoked notice and audit log records `DENIED`.

---

## 4. Release Acceptance Gates

A release candidate passes ONLY when:
- [ ] `pytest -v` in `backend/` achieves **100% pass rate** (0 skipped, 0 failed) across all 5 test modules.
- [ ] `npx tsc --noEmit` and `npm run build` in `frontend/` exit with code `0`.
- [ ] Live `uvicorn` + React SPA smoke check confirms zero console/500 errors across all platform views (`/`, `/bank-import`, `/invoices`, `/fx-studio`, `/cash-flow`, `/rm-portfolio`, `/governance`).
