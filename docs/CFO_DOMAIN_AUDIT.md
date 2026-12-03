# CFO Domain Audit — SME Digital CFO

**Audit Perspective:** Enterprise SME CFO (Treasury, Working Capital, GST/Tax, Internal Controls)  
**Scope:** Backend services (`forecast_service.py`, `insights_service.py`, `fx_service.py`, `reconciliation_service.py`, `ocr_service.py`, `auth_service.py`) and Frontend pages (`CockpitPage.tsx`, `BankStatementsPage.tsx`, `InvoicesPage.tsx`, `FxStudioPage.tsx`, `CashFlowPage.tsx`, `ReceivablesPayablesPage.tsx`, `GovernancePage.tsx`).

---

## 1. First-Time CFO Onboarding & Entity Setup

**Current State:**
- `auth_service.py` (`register_user`) creates a user with `email`, `full_name`, `role`, and `client_id`, while `reconciliation_service.py` (`create_client`) creates an `rm_clients` record with `business_name`, `industry`, `gstin` (optional), `annual_turnover_inr`, `base_currency`, and an optional `initial_account` (`bank_name`, `account_number_masked`, `account_type`, `currency`, `current_balance`, `od_limit`, `ifsc_or_swift`).
- `insights_service.py` (`get_cockpit_summary`) falls back to `"Unconfigured Organization"` if no `rm_clients` row exists.

**CFO Gaps:**
1. **No Fiscal Year / Accounting Calendar:** There is no `fiscal_year_start` (e.g., April–March for India vs. Jan–Dec). Monthly/quarterly comparisons and tax-year rollups cannot align with statutory books.
2. **Missing Statutory & Tax Identifiers:** `gstin` is optional and unvalidated; **PAN**, **CIN/LLPIN**, **TAN** (for TDS), and **GST Filing Frequency** (Monthly vs. QRMP) are absent.
3. **Opening Cash vs. OD/CC Utilization Ambiguity:** `accounts` stores `current_balance` and `od_limit`, and `get_cockpit_summary` sums `balance_inr` as `total_cash_balance_inr` and `od_limit` as `available_od_headroom_inr`. However, for a Cash Credit (CC) or Overdraft (OD) account with a negative/utilized balance, there is no distinction between **unencumbered cash** and **drawn credit**, nor is `od_limit` factored into `forecast_service.py` shortfall detection (`balance < 0.0` triggers a shortfall even if OD headroom exists).
4. **No Chart of Accounts (CoA) / Cost Centers:** `bank_transactions` uses flat categories (`PAYROLL`, `TAX_GST`, `RENT_UTILITIES`, `LOAN_EMI`, `REVENUE_SALES`, `EXPORT_RECEIPT`). There is no CoA mapping, department/cost-center tagging, or Tally/Zoho Books export mapping.

---

## 2. Working Capital & Cash-Flow Accuracy

**Current State:**
- **Runway (`CockpitPage.tsx` L163–180):** Computed on the frontend as `total_cash_balance_inr / cockpit.period_30d.outflows_inr`.
- **Cash-Flow Forecast (`forecast_service.py` `compute_cashflow_forecast`):**
  - Sums all `accounts.current_balance` into `starting_balance_inr`.
  - Schedules open AR/AP (`OPEN`, `PARTIALLY_PAID`, `OVERDUE`) with scenario-based slip (`+5d` Base, `+15d` Stress, `0d` Optimistic) and collection weights (`85–95%`).
  - Hardcodes recurring monthly obligations on fixed calendar days: Payroll on `1st`, Rent on `5th`, EMI on `10th`, GST on `20th` using 90-day medians.
  - Adds residual weekday operating inflows/outflows (`base_weekday_in`, `base_weekday_out`) on top of scheduled AR/AP.
- **Working Capital Gap (`insights_service.py` `get_working_capital_gap`):** Evaluates `max(fc_30.max_gap_inr, fc_180.max_gap_inr)` against `eligible_receivables_collateral_inr` (`0–60d AR * 0.80`) to recommend Invoice Discounting vs. Overdraft Enhancement.

**CFO Gaps & Misleading Edge Cases:**
1. **Missing Core Working Capital KPIs:** `DSO` (Days Sales Outstanding), `DPO` (Days Payable Outstanding), and `CCC` (Cash Conversion Cycle) are completely absent from both `insights_service.py` and `ReceivablesPayablesPage.tsx`.
2. **Runway Formula Flaw (`CockpitPage.tsx` L172):** Dividing total cash by **gross 30d outflows** ignores inflows and treats a profitable, high-throughput trading SME (e.g., ₹50L outflows, ₹55L inflows) as having "1.0 month runway." Runway must be based on **Net Operating Burn** (when `outflows > inflows`), and display `"Cash-Flow Positive"` when net cash flow is positive.
3. **Double-Counting Risk in `forecast_service.py`:** Adding `base_weekday_in` / `base_weekday_out` (derived from `non_rec_daily_in` / `non_rec_daily_out` in `bank_transactions`) alongside scheduled open AR/AP invoices double-counts normal customer collections and vendor payments that are already represented in `invoices`.
4. **Hardcoded Obligation Dates & Unmodeled TDS/GST Netting:** Payroll on the 1st and GST on the 20th are hardcoded rather than learned from historical `txn_date`s or entity settings. Input Tax Credit (ITC) vs. Output GST is not netted.

---

## 3. Bank Reconciliation & Internal Controls

**Current State:**
- `reconciliation_service.py` (`commit_statement_batch`) atomically commits staged/manual statement rows, updates `accounts.current_balance`, and runs `_run_auto_reconcile_in_tx`.
- `_run_auto_reconcile_in_tx` matches `UNMATCHED`/`SUGGESTED` transactions to open invoices via: exact invoice number (`0.98`), PO number (`0.91`), exact currency amount + counterparty (`0.90`), FX-tolerance `<=3%` INR + counterparty (`0.84`), or exact amount (`0.80`).
- `GovernancePage.tsx` and `governance_service.py` log `audit_logs` and `agent_runs`, and `CashFlowPage.tsx` has a draft-then-approve flow for Working Capital Referrals.

**CFO Gaps:**
1. **No Maker-Checker / Dual-Approval on Statement Commits & Reconciliations:** Any authenticated user can commit a statement batch (`commit_statement_batch`) or manually reconcile/override an invoice (`reconcile_invoice_manual`) without a Checker/Controller sign-off.
2. **No 3-Way Matching (PO → GRN/Receipt → Invoice → Bank):** `po_number` is only used as a string-match heuristic in `_run_auto_reconcile_in_tx` (L601). There is no PO master, Goods Receipt Note (GRN) quantity/rate tolerance check, or 2-way/3-way variance block before AP payment.
3. **Duplicate Handling & Period Lock Missing:** `commit_statement_batch` tracks `potential_duplicates_count` and `duplicates_included`, but does not block or require explicit CFO override for duplicate commits. More critically, there is **no Accounting Period Lock** (closing a month/quarter so historical transactions and balances cannot be mutated).

---

## 4. FX Treasury & Risk Management

**Current State:**
- `fx_service.py` caches ECB/Frankfurter rates (with deterministic Ornstein-Uhlenbeck synthetic fallback), computes 60-day percentiles, runs a 13-feature Ridge ML model (`predict_fx_conversion`) for T+1 and 14-day trajectories, and provides IST session timing (`_build_session_advisory`).
- `_build_holdings_items` aggregates `fx_holdings` with open FX AR/AP (`_aggregate_open_invoice_exposures`) to compute `net_exposure_amount`, `unrealized_pnl_base` (against `avg_cost_rate_inr`), and `target_conversion_rate`.
- `FxStudioPage.tsx` displays spot vs. target date vs. 50/50 tranche comparison.

**CFO Gaps:**
1. **No Formal FX Policy Engine:** While `net_exposure_amount` and `target_conversion_rate` exist, there is no **Hedge Ratio** tracking (e.g., % of net 90d FX exposure hedged via forwards/options vs. unhedged), no **board-approved FX policy limits** (e.g., max unhedged exposure), and no **Target Rate Alerting** (automated notification/trigger when spot crosses `target_conversion_rate`).
2. **Realized vs. Unrealized FX P&L Separation:** `unrealized_pnl_base` is computed on `fx_holdings`, but **Realized FX Gain/Loss** (difference between invoice booking rate `fx_rate_to_inr` and actual bank settlement rate at reconciliation in `_apply_invoice_match_in_tx`) is not tracked or posted to an FX Gain/Loss ledger.

---

## 5. Prioritized Go-Live Action Plan

| Priority | Action Item | Target Files | CFO Rationale |
| :--- | :--- | :--- | :--- |
| **P0** | **Fix Runway & Add DSO / DPO / CCC** | `CockpitPage.tsx`, `insights_service.py`, `ReceivablesPayablesPage.tsx` | Gross-outflow runway misleads profitable SMEs; DSO/DPO/CCC are non-negotiable CFO working-capital KPIs. |
| **P0** | **Prevent Forecast Double-Counting & Factor OD Headroom** | `forecast_service.py` | Exclude invoice-linked `bank_transactions` from `base_weekday_in/out`; evaluate shortfall against `balance + od_limit` (or separate cash vs. OD utilization). |
| **P0** | **Add Accounting Period Lock & Maker-Checker Sign-off** | `reconciliation_service.py`, `GovernancePage.tsx` | Prevents retroactive mutation of closed months and enforces dual control on statement commits and manual reconciliations. |
| **P0** | **Complete CFO Entity Onboarding** | `reconciliation_service.py` (`create_client`), `models.py` | Capture `fiscal_year_start`, `PAN`, `TAN`, validated `GSTIN`, and `od_limit` utilization at signup. |
| **P1** | **Track Realized FX Gain/Loss at Reconciliation** | `reconciliation_service.py`, `fx_service.py` | Essential for accurate P&L and statutory audit trail when settling foreign-currency invoices. |
| **P1** | **FX Policy Guardrails (Hedge Ratio & Target Rate Alerts)** | `fx_service.py`, `FxStudioPage.tsx` | Moves FX Studio from a rate predictor to a true treasury risk-management cockpit. |
| **P1** | **2-Way/3-Way PO–Invoice–Bank Variance Check** | `reconciliation_service.py`, `ocr_service.py` | Blocks AP overpayment and catches vendor billing discrepancies before cash leaves the bank. |
