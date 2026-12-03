/**
 * Canonical TypeScript contracts mirroring backend/models.py 1:1.
 */

export type ScalarValue = boolean | number | string | null;

// =============================================================================
// 1. Shared Enums
// =============================================================================

export type ActorRole = 'MSME_OWNER' | 'MSME_FINANCE' | 'BANK_RM' | 'AUDITOR' | 'SYSTEM';

export type SupportedCurrency = 'USD' | 'EUR' | 'GBP' | 'SGD' | 'HKD' | 'THB' | 'PHP' | 'INR';

export type TransactionDirection = 'credit' | 'debit';

export type TransactionCategory =
  | 'REVENUE_SALES'
  | 'EXPORT_RECEIPT'
  | 'SUPPLIER_PAYMENT'
  | 'PAYROLL'
  | 'RENT_UTILITIES'
  | 'TAX_GST'
  | 'LOGISTICS_FREIGHT'
  | 'BANK_CHARGES'
  | 'FX_CONVERSION'
  | 'LOAN_EMI'
  | 'CAPEX'
  | 'OTHER_UNCATEGORIZED';

export type InvoiceDocType = 'PO_INVOICE' | 'NON_PO_INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';

export type InvoiceDirection = 'RECEIVABLE' | 'PAYABLE';

export type InvoiceStatus =
  | 'OPEN'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'OVERDUE'
  | 'APPLIED_CREDIT'
  | 'DISPUTED';

export type FxActionRecommendation =
  | 'CONVERT_NOW'
  | 'WAIT_FOR_OPTIMAL_DAY'
  | 'TRANCHE_SPLIT_50_50';

export type FxDirection = 'UP' | 'DOWN' | 'FLAT';

export type ConsentScope =
  | 'SUMMARY_KPI'
  | 'CASHFLOW_FORECAST'
  | 'WORKING_CAPITAL_SIGNAL'
  | 'FX_EXPOSURE_SUMMARY'
  | 'RAW_TRANSACTIONS'
  | 'RAW_INVOICES';

export type ReferralStatus =
  | 'DRAFT_SUGGESTION'
  | 'MSME_APPROVED'
  | 'SENT_TO_RM'
  | 'RM_IN_PROGRESS'
  | 'DECLINED_BY_MSME'
  | 'BANK_SANCTIONED'
  | 'BANK_CLOSED';

export type AccountType = 'CURRENT' | 'OD_CC' | 'EEFC_FX' | 'SAVINGS';

export type FileFormat =
  | 'CSV'
  | 'TSV'
  | 'XLSX'
  | 'XLS'
  | 'PDF_TEXT'
  | 'PDF_OCR'
  | 'SAMPLE_GENERATED';

export type BatchStatus = 'STAGED' | 'COMMITTED' | 'DISCARDED';

export type OcrEngine = 'EMBEDDED_TEXT' | 'RAPIDOCR' | 'PYTESSERACT' | 'MANUAL' | 'SEED';

export type ReconciliationStatus = 'UNMATCHED' | 'SUGGESTED' | 'MATCHED' | 'EXCLUDED';

export type HoldingType = 'EEFC_OR_TREASURY' | 'RECEIVABLE_POOL' | 'MANUAL_RESERVE';

export type FxDataSource = 'FRANKFURTER_ECB' | 'DERIVED_CROSS' | 'FALLBACK_SYNTHETIC';

export type FxIntent = 'SELL_FX' | 'BUY_FX';

export type LiquidityGrade = 'PEAK' | 'HIGH' | 'MODERATE' | 'LOW_OFF_HOURS';

export type ConsentStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED';

export type GranteeRole = 'BANK_RM' | 'AI_ENGINE' | 'AA_CONNECTOR';

export type AgentType =
  | 'CASHFLOW_FORECAST'
  | 'FX_PREDICTION'
  | 'INVOICE_OCR'
  | 'STATEMENT_INGESTION'
  | 'BUSINESS_INSIGHTS'
  | 'WC_GAP_ADVISOR'
  | 'RM_BRIEF_GENERATOR';

export type HumanReviewStatus = 'NOT_REQUIRED' | 'PENDING_REVIEW' | 'APPROVED' | 'OVERRIDDEN';

export type AuditOutcome = 'SUCCESS' | 'DENIED' | 'ERROR';

export type RecommendedFacility =
  | 'OVERDRAFT_ENHANCEMENT'
  | 'INVOICE_DISCOUNTING'
  | 'EXPORT_PACKING_CREDIT'
  | 'SHORT_TERM_WCTL'
  | 'FX_HEDGING_LINE';

export type RiskBand = 'LOW' | 'MODERATE' | 'WATCH' | 'HIGH';

export type RelationshipTier = 'EMERGING_MSME' | 'GROWTH_MSME' | 'MID_CORPORATE';

// =============================================================================
// 2. Error & Health Contracts
// =============================================================================

export interface ErrorDetail {
  code: string;
  message: string;
  details: Record<string, unknown>;
  request_id: string;
}

export interface ErrorResponse {
  error: ErrorDetail;
}

export interface LlmProviderStatus {
  mode?: string;
  base_url?: string;
  available?: boolean;
  active_model?: string | null;
  installed_models?: string[];
  reason?: string;
}

export interface HealthResponse {
  status: string;
  database: string;
  ocr_engines: Record<string, boolean>;
  ml_engine: string;
  fx_feed_mode: string;
  llm_provider?: LlmProviderStatus;
}

// =============================================================================
// 3. Accounts, Cockpit, AR/AP & Insights Contracts
// =============================================================================

export interface InitialAccountInput {
  bank_name: string;
  account_number_masked: string;
  account_type: AccountType;
  currency: SupportedCurrency;
  current_balance: number;
  od_limit: number;
  ifsc_or_swift?: string | null;
}

export interface ClientProfileRecord {
  client_id: string;
  business_name: string;
  industry: string;
  gstin: string | null;
  pan?: string | null;
  fiscal_year_start?: string;
  period_lock_date?: string | null;
  annual_turnover_inr: number;
  base_currency: SupportedCurrency;
  relationship_tier: RelationshipTier;
  health_score: number;
  risk_band: RiskBand;
  primary_rm_id: string;
  primary_rm_name: string;
  created_at: string;
}

export interface ClientCreateRequest {
  business_name: string;
  industry: string;
  gstin?: string | null;
  pan?: string | null;
  fiscal_year_start?: string;
  period_lock_date?: string | null;
  annual_turnover_inr: number;
  base_currency: SupportedCurrency;
  relationship_tier?: RelationshipTier;
  primary_rm_id?: string;
  primary_rm_name?: string;
  initial_account?: InitialAccountInput;
}

export interface ClientUpdateRequest {
  business_name?: string;
  industry?: string;
  base_currency?: SupportedCurrency;
  annual_turnover_inr?: number;
  fiscal_year_start?: string;
  gstin?: string | null;
  pan?: string | null;
}

export interface AccountCreateRequest {
  client_id: string;
  bank_name: string;
  account_number_masked: string;
  account_type: AccountType;
  currency: SupportedCurrency;
  current_balance: number;
  od_limit?: number;
  ifsc_or_swift?: string | null;
  is_primary?: boolean;
}

export interface AccountUpdateRequest {
  current_balance?: number;
  od_limit?: number;
  bank_name?: string;
  is_primary?: boolean;
}

export interface AccountRecord {
  id: string;
  client_id: string;
  bank_name: string;
  account_number_masked: string;
  account_type: AccountType;
  currency: SupportedCurrency;
  current_balance: number;
  balance_inr: number;
  od_limit: number;
  ifsc_or_swift: string | null;
  is_primary: boolean;
  last_synced_at: string;
  created_at?: string | null;
}

export interface Period30dSummary {
  inflows_inr: number;
  outflows_inr: number;
  net_cashflow_inr: number;
  transaction_count: number;
}

export interface Forecast30dAlert {
  has_shortfall: boolean;
  shortfall_date: string | null;
  projected_gap_inr: number;
  confidence_pct: number;
}

export interface CockpitSummaryResponse {
  client_id: string;
  business_name: string;
  base_currency: SupportedCurrency;
  total_cash_balance_inr: number;
  available_od_headroom_inr: number;
  accounts: AccountRecord[];
  period_30d: Period30dSummary;
  forecast_30d_alert: Forecast30dAlert;
  open_receivables_inr: number;
  open_payables_inr: number;
  fx_holdings_total_inr: number;
  primary_bank_share_pct: number;
  recent_anomalies_count: number;
  top_recommendations: string[];
  net_burn_inr?: number;
  runway_months?: number | null;
  dso_days?: number;
  dpo_days?: number;
  ccc_days?: number;
}

export interface AgeingBuckets {
  current_0_30: number;
  days_31_60: number;
  days_61_90: number;
  days_90_plus: number;
  total: number;
}

export interface ArApPriorityItem {
  invoice_id: string;
  invoice_number: string;
  direction: InvoiceDirection;
  counterparty_name: string;
  currency: SupportedCurrency;
  outstanding_amount: number;
  outstanding_inr: number;
  due_date: string | null;
  days_overdue: number;
  priority_action: string;
}

export interface ArApAgeingResponse {
  client_id: string;
  as_of_date: string;
  receivables_buckets: AgeingBuckets;
  payables_buckets: AgeingBuckets;
  priority_queue: ArApPriorityItem[];
}

export interface MonthlyTrendItem {
  month: string;
  revenue_inr: number;
  expense_inr: number;
  margin_pct: number;
}

export interface CostDriverItem {
  category: string;
  amount_inr: number;
  share_pct: number;
}

export interface SpendAnomalyItem {
  id: string;
  txn_date: string;
  description: string;
  category: string;
  amount_inr: number;
  z_score: number;
  baseline_median_inr: number;
  explanation: string;
}

export interface BusinessInsightsResponse {
  client_id: string;
  window_days: number;
  revenue_total_inr: number;
  expense_total_inr: number;
  operating_margin_pct: number;
  monthly_trends: MonthlyTrendItem[];
  top_cost_drivers: CostDriverItem[];
  anomalies: SpendAnomalyItem[];
}

// =============================================================================
// 4. Cash-Flow Forecast Contracts
// =============================================================================

export interface ForecastPoint {
  date: string;
  projected_inflow_inr: number;
  projected_outflow_inr: number;
  projected_balance_inr: number;
  lower_band_inr: number;
  upper_band_inr: number;
  shortfall_flag: boolean;
}

export interface WhatIfLever {
  lever_id: string;
  label: string;
  impact_on_min_balance_inr: number;
  eliminates_shortfall: boolean;
}

export interface CashflowForecastResponse {
  client_id: string;
  horizon_days: number;
  generated_at: string;
  current_balance_inr: number;
  od_headroom_inr?: number;
  min_projected_balance_inr: number;
  shortfall_detected: boolean;
  shortfall_date: string | null;
  max_gap_inr: number;
  confidence_pct: number;
  points: ForecastPoint[];
  assumptions: string[];
  what_if_levers: WhatIfLever[];
}

// =============================================================================
// 5. Universal Bank Statement Importer & Ledger Contracts
// =============================================================================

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
  raw_extra_columns: Record<string, ScalarValue>;
  custom_tags: string[];
  custom_metadata: Record<string, ScalarValue>;
  validation_warnings: string[];
}

export interface StatementParseResponse {
  batch_id: string;
  client_id: string;
  account_id: string;
  filename: string;
  file_format: FileFormat;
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

export interface StatementCommitResponse {
  batch_id: string;
  status: BatchStatus;
  committed_count: number;
  user_added_count: number;
  duplicates_included_count: number;
  net_account_delta: number;
  updated_account_balance: number;
  reconciled_invoices_count: number;
  committed_transaction_ids: string[];
  agent_run_id: string;
  audit_log_id: string;
}

export interface StatementBatchSummary {
  id: string;
  client_id: string;
  account_id: string | null;
  filename: string;
  file_format: FileFormat;
  status: BatchStatus;
  detected_columns: string[];
  total_rows_parsed: number;
  potential_duplicates_count: number;
  committed_rows_count: number;
  warnings: string[];
  uploaded_by: string;
  created_at: string;
  committed_at: string | null;
}

export interface TransactionRecord {
  id: string;
  client_id: string;
  account_id: string;
  batch_id: string | null;
  source_type: string;
  source_row_index: number | null;
  is_user_added: boolean;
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
  sub_category: string | null;
  reconciliation_status: ReconciliationStatus;
  matched_invoice_id: string | null;
  dedup_fingerprint: string;
  is_potential_duplicate: boolean;
  raw_extra_columns: Record<string, ScalarValue>;
  custom_tags: string[];
  custom_metadata: Record<string, ScalarValue>;
  notes: string | null;
  created_at: string;
}

export interface TransactionsListResponse {
  total: number;
  transactions: TransactionRecord[];
}

export interface ManualTransactionEntry {
  txn_date: string;
  value_date?: string | null;
  description: string;
  counterparty?: string | null;
  reference_no?: string | null;
  direction: TransactionDirection;
  amount: number;
  currency: SupportedCurrency;
  category: string;
  matched_invoice_id?: string | null;
  raw_extra_columns?: Record<string, ScalarValue>;
  custom_tags?: string[];
  custom_metadata?: Record<string, ScalarValue>;
  notes?: string | null;
}

export interface ManualTransactionBulkRequest {
  client_id: string;
  account_id: string;
  entries: ManualTransactionEntry[];
}

export interface ManualTransactionBulkResponse {
  inserted_count: number;
  transactions: TransactionRecord[];
  updated_account_balance: number;
  audit_log_id: string;
}

export interface AutoReconcileMatch {
  transaction_id: string;
  invoice_id: string;
  invoice_number: string;
  confidence: number;
  match_reason: string;
}

export interface AutoReconcileResponse {
  client_id: string;
  matched_count: number;
  suggested_count: number;
  unmatched_count: number;
  matches: AutoReconcileMatch[];
  audit_log_id: string;
}

// =============================================================================
// 6. Invoice Intelligence & OCR Contracts
// =============================================================================

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unit_price: number;
  tax_pct?: number | null;
  amount: number;
}

export interface InvoiceRecord {
  id: string;
  client_id: string;
  source_filename: string | null;
  file_sha256: string | null;
  doc_type: InvoiceDocType;
  direction: InvoiceDirection;
  invoice_number: string;
  po_number: string | null;
  reference_invoice_number: string | null;
  counterparty_name: string;
  counterparty_tax_id: string | null;
  issue_date: string;
  original_date_raw: string | null;
  due_date: string | null;
  currency: SupportedCurrency;
  subtotal_amount: number;
  tax_amount: number;
  gross_amount: number;
  signed_amount: number;
  fx_rate_to_inr: number;
  signed_amount_inr: number;
  paid_amount: number;
  status: InvoiceStatus;
  page_count: number;
  pages_ocr_processed: number;
  ocr_engine: OcrEngine;
  ocr_confidence: number;
  line_items: InvoiceLineItem[];
  extracted_fields: Record<string, unknown>;
  raw_ocr_text: string | null;
  warnings: string[];
  reconciled_txn_id: string | null;
  human_reviewed: boolean;
  created_at: string;
  updated_at: string;
}

export interface InvoicesListResponse {
  total: number;
  invoices: InvoiceRecord[];
}

export interface InvoicePatchRequest {
  doc_type?: InvoiceDocType;
  direction?: InvoiceDirection;
  invoice_number?: string;
  po_number?: string | null;
  reference_invoice_number?: string | null;
  counterparty_name?: string;
  counterparty_tax_id?: string | null;
  issue_date?: string;
  due_date?: string | null;
  currency?: SupportedCurrency;
  subtotal_amount?: number;
  tax_amount?: number;
  gross_amount?: number;
  status?: InvoiceStatus;
  line_items?: InvoiceLineItem[];
  human_reviewed?: boolean;
}

export interface InvoiceReconcileRequest {
  client_id: string;
  transaction_id: string;
  matched_amount?: number;
}

export interface InvoiceReconcileResponse {
  invoice: InvoiceRecord;
  transaction: TransactionRecord;
  audit_log_id: string;
}

// =============================================================================
// 7. FX Intelligence & Conversion Prediction Contracts
// =============================================================================

export interface FxRateOverviewItem {
  pair: string;
  currency: SupportedCurrency;
  spot_rate: number;
  delta_24h_pct: number;
  delta_7d_pct: number;
  delta_30d_pct: number;
  percentile_60d: number;
  high_60d: number;
  low_60d: number;
}

export interface FxHoldingItem {
  id: string;
  currency: SupportedCurrency;
  held_amount: number;
  holding_type: HoldingType;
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

export interface FxOverviewResponse {
  client_id: string;
  base_currency: SupportedCurrency;
  as_of_date: string;
  data_source: FxDataSource;
  rates: FxRateOverviewItem[];
  holdings: FxHoldingItem[];
  total_held_value_base: number;
  total_net_exposure_base: number;
}

export interface FxHoldingUpsertItem {
  currency: SupportedCurrency;
  held_amount: number;
  holding_type: HoldingType;
  avg_cost_rate_inr?: number | null;
  target_conversion_rate?: number | null;
  notes?: string | null;
}

export interface FxHoldingsUpsertRequest {
  client_id: string;
  items: FxHoldingUpsertItem[];
}

export interface FxHoldingsUpsertResponse {
  client_id: string;
  holdings: FxHoldingItem[];
  total_held_value_base: number;
  audit_log_id: string;
}

export interface FxFeatureExplanation {
  feature: string;
  impact_bps: number;
  description: string;
}

export interface FxNextDayPrediction {
  date: string;
  predicted_rate: number;
  lower_band: number;
  upper_band: number;
  direction: FxDirection;
  model_confidence_pct: number;
  expected_delta_bps: number;
  feature_explanations: FxFeatureExplanation[];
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

export interface FxBestDayRecommendation {
  best_date: string;
  day_offset: number;
  predicted_rate: number;
  action: FxActionRecommendation;
  expected_gain_amount: number;
  expected_gain_pct: number;
  rationale: string;
}

export interface FxSessionWindow {
  window_id: string;
  label: string;
  ist_range: string;
  utc_range: string;
  liquidity_grade: LiquidityGrade;
  typical_spread_bps: number;
  is_open_now: boolean;
  advisory_note: string;
}

export interface FxSessionAdvisory {
  current_ist_time: string;
  recommended_window_id: string;
  recommended_window_label: string;
  estimated_spread_savings_bps: number;
  estimated_spread_savings_amount: number;
  windows: FxSessionWindow[];
}

export interface FxHistoricalPoint {
  date: string;
  rate: number;
}

export interface FxModelMetadata {
  algorithm: string;
  model_version: string;
  r2_walk_forward: number;
  directional_accuracy_pct: number;
  mae_bps: number;
  data_source: FxDataSource;
  training_points: number;
}

export interface FxPredictionResponse {
  pair: string;
  source_currency: SupportedCurrency;
  target_currency: SupportedCurrency;
  amount: number;
  intent: FxIntent;
  horizon_days: number;
  spot_rate: number;
  spot_date: string;
  today_converted_amount: number;
  next_day_prediction: FxNextDayPrediction;
  trajectory: FxTrajectoryPoint[];
  best_day_recommendation: FxBestDayRecommendation;
  session_advisory: FxSessionAdvisory;
  historical_series: FxHistoricalPoint[];
  model_metadata: FxModelMetadata;
}

export interface FxRefreshResponse {
  base_currency: SupportedCurrency;
  synced_dates_count: number;
  synced_rows_count: number;
  latest_date: string;
  data_source: FxDataSource;
}

// =============================================================================
// 8. Working Capital & Bank RM Intelligence Contracts
// =============================================================================

export interface WorkingCapitalReferralRecord {
  id: string;
  client_id: string;
  estimated_gap_inr: number;
  gap_peak_date: string;
  recommended_facility: RecommendedFacility;
  requested_amount_inr: number;
  rationale: string;
  supporting_metrics: Record<string, unknown>;
  status: ReferralStatus;
  consent_id: string | null;
  msme_approved_by: string | null;
  msme_approved_at: string | null;
  assigned_rm_id: string | null;
  rm_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkingCapitalGapResponse {
  client_id: string;
  gap_30d_inr: number;
  gap_30d_date: string | null;
  gap_180d_inr: number;
  gap_180d_date: string | null;
  eligible_receivables_collateral_inr: number;
  recommended_facility: RecommendedFacility;
  recommended_amount_inr: number;
  estimated_monthly_carrying_cost_inr: number;
  rationale: string;
  referrals: WorkingCapitalReferralRecord[];
}

export interface WorkingCapitalReferralCreateRequest {
  client_id: string;
  recommended_facility?: RecommendedFacility;
  requested_amount_inr?: number;
  rationale?: string;
}

export interface WorkingCapitalReferralApproveRequest {
  approved_by: string;
  requested_amount_inr?: number;
  consent_duration_days?: number;
}

export interface RmPortfolioClientItem {
  client_id: string;
  business_name: string;
  industry: string;
  relationship_tier: RelationshipTier;
  primary_rm_id: string;
  primary_rm_name: string;
  consent_status: 'ACTIVE' | 'REVOKED' | 'MISSING' | 'EXPIRED';
  consent_id: string | null;
  health_score: number | null;
  risk_band: RiskBand | null;
  primary_bank_share_pct: number | null;
  total_cash_balance_inr: number | null;
  projected_30d_gap_inr: number | null;
  fx_exposure_inr: number | null;
  approved_referrals_count: number;
  opportunity_signal: string | null;
  last_activity_at: string;
}

export interface RmPortfolioResponse {
  rm_id: string;
  total_clients: number;
  consented_clients_count: number;
  open_approved_referrals_count: number;
  clients: RmPortfolioClientItem[];
}

export interface RmClientBriefResponse {
  client_id: string;
  business_name: string;
  industry: string;
  relationship_tier: RelationshipTier;
  consent_id: string;
  consent_scopes: ConsentScope[];
  health_score: number;
  risk_band: RiskBand;
  primary_bank_share_pct: number;
  annual_turnover_inr: number;
  health_drivers: string[];
  cashflow_pressure_summary: string;
  fx_hedging_angle: string;
  suggested_talking_points: string[];
  approved_referrals: WorkingCapitalReferralRecord[];
  raw_transactions?: TransactionRecord[] | null;
  raw_invoices?: InvoiceRecord[] | null;
  agent_run_id: string;
  generated_at: string;
}

export type RmBriefResponse = RmClientBriefResponse;

export interface RmActionRequest {
  referral_id: string;
  new_status: 'RM_IN_PROGRESS' | 'BANK_SANCTIONED' | 'BANK_CLOSED';
  rm_notes?: string;
}

export interface RmActionResponse {
  referral: WorkingCapitalReferralRecord;
  audit_log_id: string;
}

// =============================================================================
// 9. Governance, Consents, Agent Runs & Audit Logs
// =============================================================================

export interface ConsentRecord {
  id: string;
  client_id: string;
  grantee_role: GranteeRole;
  purpose: string;
  scopes: ConsentScope[];
  status: ConsentStatus;
  granted_by: string;
  granted_at: string;
  expires_at: string;
  revoked_at: string | null;
  revocation_reason: string | null;
}

export interface ConsentCreateRequest {
  client_id: string;
  grantee_role: GranteeRole;
  purpose: string;
  scopes: ConsentScope[];
  duration_days?: number;
}

export interface ConsentCreateResponse {
  consent: ConsentRecord;
  audit_log_id: string;
}

export interface ConsentRevokeRequest {
  reason: string;
}

export interface ConsentRevokeResponse {
  consent: ConsentRecord;
  audit_log_id: string;
}

export interface AgentRunRecord {
  id: string;
  client_id: string;
  agent_type: AgentType;
  model_name: string;
  model_version: string;
  consent_id: string | null;
  input_summary: Record<string, unknown>;
  output_summary: Record<string, unknown>;
  confidence_score: number | null;
  explanation: string;
  human_review_status: HumanReviewStatus;
  latency_ms: number;
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  client_id: string;
  actor_id: string;
  actor_role: ActorRole;
  action: string;
  resource_type: string;
  resource_id: string | null;
  consent_id: string | null;
  outcome: AuditOutcome;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface FactoryResetRequest {
  confirm: boolean;
  clear_fx_cache?: boolean;
}

export interface FactoryResetResponse {
  status: string;
  message?: string;
  deleted_counts?: Record<string, number>;
  fx_cache_cleared?: boolean;
  reset_at?: string;
}

// =============================================================================
// 10. AI CFO Assistant Contracts
// =============================================================================

export interface AssistantCitation {
  type?: string;
  id?: string;
  label?: string;
  route?: string;
  [key: string]: unknown;
}

export interface AssistantQueryRequest {
  client_id: string;
  question: string;
  mode: string;
}

export interface AssistantQueryResponse {
  answer: string;
  citations: AssistantCitation[];
  data_points_used: Record<string, unknown>;
  confidence_note: string;
  agent_run_id: string;
  model_used?: string;
}

// =============================================================================
// 11. Enterprise Authentication Contracts
// =============================================================================

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  role: Exclude<ActorRole, 'SYSTEM'>;
  client_id?: string | null;
  is_active?: boolean;
  created_at?: string;
}

export interface AuthLoginRequest {
  email: string;
  password: string;
}

export interface AuthRegisterRequest {
  email: string;
  password: string;
  full_name: string;
  role: Exclude<ActorRole, 'SYSTEM'>;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

export interface AuthUserUpdateRequest {
  full_name: string;
}
