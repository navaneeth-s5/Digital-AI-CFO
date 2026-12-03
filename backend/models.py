"""Canonical Pydantic v2 DTOs, enums, and API contracts for SME Digital CFO."""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional, Union

from pydantic import BaseModel, Field

from config import DEFAULT_ACTOR_ID, DEFAULT_CLIENT_ID, DEFAULT_RM_ID, DEFAULT_RM_NAME

ScalarValue = Union[bool, int, float, str, None]


# =============================================================================
# 1. Shared Enums
# =============================================================================


class ActorRole(str, Enum):
    MSME_OWNER = "MSME_OWNER"
    MSME_FINANCE = "MSME_FINANCE"
    BANK_RM = "BANK_RM"
    AUDITOR = "AUDITOR"
    SYSTEM = "SYSTEM"


class SupportedCurrency(str, Enum):
    USD = "USD"
    EUR = "EUR"
    GBP = "GBP"
    SGD = "SGD"
    HKD = "HKD"
    THB = "THB"
    PHP = "PHP"
    INR = "INR"


class TransactionDirection(str, Enum):
    credit = "credit"
    debit = "debit"


class TransactionCategory(str, Enum):
    REVENUE_SALES = "REVENUE_SALES"
    EXPORT_RECEIPT = "EXPORT_RECEIPT"
    SUPPLIER_PAYMENT = "SUPPLIER_PAYMENT"
    PAYROLL = "PAYROLL"
    RENT_UTILITIES = "RENT_UTILITIES"
    TAX_GST = "TAX_GST"
    LOGISTICS_FREIGHT = "LOGISTICS_FREIGHT"
    BANK_CHARGES = "BANK_CHARGES"
    FX_CONVERSION = "FX_CONVERSION"
    LOAN_EMI = "LOAN_EMI"
    CAPEX = "CAPEX"
    OTHER_UNCATEGORIZED = "OTHER_UNCATEGORIZED"


class InvoiceDocType(str, Enum):
    PO_INVOICE = "PO_INVOICE"
    NON_PO_INVOICE = "NON_PO_INVOICE"
    CREDIT_NOTE = "CREDIT_NOTE"
    DEBIT_NOTE = "DEBIT_NOTE"


class InvoiceDirection(str, Enum):
    RECEIVABLE = "RECEIVABLE"
    PAYABLE = "PAYABLE"


class InvoiceStatus(str, Enum):
    OPEN = "OPEN"
    PARTIALLY_PAID = "PARTIALLY_PAID"
    PAID = "PAID"
    OVERDUE = "OVERDUE"
    APPLIED_CREDIT = "APPLIED_CREDIT"
    DISPUTED = "DISPUTED"


class FxActionRecommendation(str, Enum):
    CONVERT_NOW = "CONVERT_NOW"
    WAIT_FOR_OPTIMAL_DAY = "WAIT_FOR_OPTIMAL_DAY"
    TRANCHE_SPLIT_50_50 = "TRANCHE_SPLIT_50_50"


class FxDirection(str, Enum):
    UP = "UP"
    DOWN = "DOWN"
    FLAT = "FLAT"


class ConsentScope(str, Enum):
    SUMMARY_KPI = "SUMMARY_KPI"
    CASHFLOW_FORECAST = "CASHFLOW_FORECAST"
    WORKING_CAPITAL_SIGNAL = "WORKING_CAPITAL_SIGNAL"
    FX_EXPOSURE_SUMMARY = "FX_EXPOSURE_SUMMARY"
    RAW_TRANSACTIONS = "RAW_TRANSACTIONS"
    RAW_INVOICES = "RAW_INVOICES"


class ReferralStatus(str, Enum):
    DRAFT_SUGGESTION = "DRAFT_SUGGESTION"
    MSME_APPROVED = "MSME_APPROVED"
    SENT_TO_RM = "SENT_TO_RM"
    RM_IN_PROGRESS = "RM_IN_PROGRESS"
    DECLINED_BY_MSME = "DECLINED_BY_MSME"
    BANK_SANCTIONED = "BANK_SANCTIONED"
    BANK_CLOSED = "BANK_CLOSED"


class AccountType(str, Enum):
    CURRENT = "CURRENT"
    OD_CC = "OD_CC"
    EEFC_FX = "EEFC_FX"
    SAVINGS = "SAVINGS"


class FileFormat(str, Enum):
    CSV = "CSV"
    TSV = "TSV"
    XLSX = "XLSX"
    XLS = "XLS"
    PDF_TEXT = "PDF_TEXT"
    PDF_OCR = "PDF_OCR"
    SAMPLE_GENERATED = "SAMPLE_GENERATED"


class BatchStatus(str, Enum):
    STAGED = "STAGED"
    COMMITTED = "COMMITTED"
    DISCARDED = "DISCARDED"


class OcrEngine(str, Enum):
    EMBEDDED_TEXT = "EMBEDDED_TEXT"
    RAPIDOCR = "RAPIDOCR"
    PYTESSERACT = "PYTESSERACT"
    MANUAL = "MANUAL"
    SEED = "SEED"


class ReconciliationStatus(str, Enum):
    UNMATCHED = "UNMATCHED"
    SUGGESTED = "SUGGESTED"
    MATCHED = "MATCHED"
    EXCLUDED = "EXCLUDED"


class HoldingType(str, Enum):
    EEFC_OR_TREASURY = "EEFC_OR_TREASURY"
    RECEIVABLE_POOL = "RECEIVABLE_POOL"
    MANUAL_RESERVE = "MANUAL_RESERVE"


class FxDataSource(str, Enum):
    FRANKFURTER_ECB = "FRANKFURTER_ECB"
    DERIVED_CROSS = "DERIVED_CROSS"
    FALLBACK_SYNTHETIC = "FALLBACK_SYNTHETIC"


class FxIntent(str, Enum):
    SELL_FX = "SELL_FX"
    BUY_FX = "BUY_FX"


class LiquidityGrade(str, Enum):
    PEAK = "PEAK"
    HIGH = "HIGH"
    MODERATE = "MODERATE"
    LOW_OFF_HOURS = "LOW_OFF_HOURS"


class ConsentStatus(str, Enum):
    ACTIVE = "ACTIVE"
    REVOKED = "REVOKED"
    EXPIRED = "EXPIRED"


class GranteeRole(str, Enum):
    BANK_RM = "BANK_RM"
    AI_ENGINE = "AI_ENGINE"
    AA_CONNECTOR = "AA_CONNECTOR"


class AgentType(str, Enum):
    CASHFLOW_FORECAST = "CASHFLOW_FORECAST"
    FX_PREDICTION = "FX_PREDICTION"
    INVOICE_OCR = "INVOICE_OCR"
    STATEMENT_INGESTION = "STATEMENT_INGESTION"
    BUSINESS_INSIGHTS = "BUSINESS_INSIGHTS"
    WC_GAP_ADVISOR = "WC_GAP_ADVISOR"
    RM_BRIEF_GENERATOR = "RM_BRIEF_GENERATOR"


class HumanReviewStatus(str, Enum):
    NOT_REQUIRED = "NOT_REQUIRED"
    PENDING_REVIEW = "PENDING_REVIEW"
    APPROVED = "APPROVED"
    OVERRIDDEN = "OVERRIDDEN"


class AuditOutcome(str, Enum):
    SUCCESS = "SUCCESS"
    DENIED = "DENIED"
    ERROR = "ERROR"


class RecommendedFacility(str, Enum):
    OVERDRAFT_ENHANCEMENT = "OVERDRAFT_ENHANCEMENT"
    INVOICE_DISCOUNTING = "INVOICE_DISCOUNTING"
    EXPORT_PACKING_CREDIT = "EXPORT_PACKING_CREDIT"
    SHORT_TERM_WCTL = "SHORT_TERM_WCTL"
    FX_HEDGING_LINE = "FX_HEDGING_LINE"


class RiskBand(str, Enum):
    LOW = "LOW"
    MODERATE = "MODERATE"
    WATCH = "WATCH"
    HIGH = "HIGH"


class RelationshipTier(str, Enum):
    EMERGING_MSME = "EMERGING_MSME"
    GROWTH_MSME = "GROWTH_MSME"
    MID_CORPORATE = "MID_CORPORATE"


# =============================================================================
# 2. Error & Health Contracts
# =============================================================================


class ErrorDetail(BaseModel):
    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)
    request_id: str


class ErrorResponse(BaseModel):
    error: ErrorDetail


class HealthResponse(BaseModel):
    status: str
    database: str
    ocr_engines: dict[str, bool]
    ml_engine: str
    fx_feed_mode: str
    llm_provider: dict[str, Any] = Field(default_factory=dict)


# =============================================================================
# 3. Accounts, Cockpit, AR/AP & Insights Contracts
# =============================================================================


class AccountRecord(BaseModel):
    id: str
    client_id: str
    bank_name: str
    account_number_masked: str
    account_type: AccountType
    currency: SupportedCurrency
    current_balance: float
    balance_inr: float = 0.0
    od_limit: float = 0.0
    ifsc_or_swift: Optional[str] = None
    is_primary: bool
    last_synced_at: str
    created_at: Optional[str] = None


class InitialAccountRequest(BaseModel):
    bank_name: str = Field(min_length=1)
    account_number_masked: str = Field(min_length=1)
    account_type: AccountType = AccountType.CURRENT
    currency: SupportedCurrency = SupportedCurrency.INR
    current_balance: float = 0.0
    od_limit: float = Field(default=0.0, ge=0)
    ifsc_or_swift: Optional[str] = None
    is_primary: bool = True


class AccountCreateRequest(InitialAccountRequest):
    client_id: str = DEFAULT_CLIENT_ID


class AccountUpdateRequest(BaseModel):
    bank_name: Optional[str] = None
    account_number_masked: Optional[str] = None
    account_type: Optional[AccountType] = None
    current_balance: Optional[float] = None
    od_limit: Optional[float] = Field(default=None, ge=0)
    ifsc_or_swift: Optional[str] = None
    is_primary: Optional[bool] = None


class ClientCreateRequest(BaseModel):
    client_id: Optional[str] = None
    business_name: str = Field(min_length=1)
    industry: str = Field(min_length=1)
    gstin: Optional[str] = None
    annual_turnover_inr: float = Field(default=0.0, ge=0)
    base_currency: SupportedCurrency = SupportedCurrency.INR
    fiscal_year_start: str = "04-01"
    pan: Optional[str] = None
    period_lock_date: Optional[str] = None
    primary_rm_id: str = DEFAULT_RM_ID
    primary_rm_name: str = DEFAULT_RM_NAME
    relationship_tier: RelationshipTier = RelationshipTier.GROWTH_MSME
    primary_bank_share_pct: float = Field(default=0.0, ge=0, le=100)
    initial_account: Optional[InitialAccountRequest] = None


class ClientUpdateRequest(BaseModel):
    business_name: Optional[str] = None
    industry: Optional[str] = None
    gstin: Optional[str] = None
    pan: Optional[str] = None
    fiscal_year_start: Optional[str] = None
    base_currency: Optional[SupportedCurrency] = None
    annual_turnover_inr: Optional[float] = Field(default=None, ge=0)


class ClientProfileRecord(BaseModel):
    client_id: str
    business_name: str
    industry: str
    gstin: Optional[str] = None
    annual_turnover_inr: float
    primary_rm_id: str
    primary_rm_name: str
    relationship_tier: RelationshipTier
    base_currency: SupportedCurrency
    fiscal_year_start: str = "04-01"
    pan: Optional[str] = None
    period_lock_date: Optional[str] = None
    health_score: int
    risk_band: RiskBand
    primary_bank_share_pct: float
    last_activity_at: str
    created_at: str
    accounts: list[AccountRecord] = Field(default_factory=list)


class Period30dSummary(BaseModel):
    inflows_inr: float
    outflows_inr: float
    net_cashflow_inr: float
    transaction_count: int


class Forecast30dAlert(BaseModel):
    has_shortfall: bool
    shortfall_date: Optional[str] = None
    projected_gap_inr: float = 0.0
    confidence_pct: float = 0.0


class CockpitSummaryResponse(BaseModel):
    client_id: str
    business_name: str
    base_currency: SupportedCurrency = SupportedCurrency.INR
    total_cash_balance_inr: float
    available_od_headroom_inr: float
    accounts: list[AccountRecord]
    period_30d: Period30dSummary
    forecast_30d_alert: Forecast30dAlert
    open_receivables_inr: float
    open_payables_inr: float
    fx_holdings_total_inr: float
    primary_bank_share_pct: float
    recent_anomalies_count: int
    top_recommendations: list[str]
    net_burn_inr: float = 0.0
    runway_months: Optional[float] = None
    dso_days: float = 0.0
    dpo_days: float = 0.0
    ccc_days: float = 0.0


class AgeingBuckets(BaseModel):
    current_0_30: float
    days_31_60: float
    days_61_90: float
    days_90_plus: float
    total: float


class ArApPriorityItem(BaseModel):
    invoice_id: str
    invoice_number: str
    direction: InvoiceDirection
    counterparty_name: str
    currency: SupportedCurrency
    outstanding_amount: float
    outstanding_inr: float
    due_date: Optional[str] = None
    days_overdue: int
    priority_action: str


class ArApAgeingResponse(BaseModel):
    client_id: str
    as_of_date: str
    receivables_buckets: AgeingBuckets
    payables_buckets: AgeingBuckets
    priority_queue: list[ArApPriorityItem]


class MonthlyTrendItem(BaseModel):
    month: str
    revenue_inr: float
    expense_inr: float
    margin_pct: float


class CostDriverItem(BaseModel):
    category: str
    amount_inr: float
    share_pct: float


class SpendAnomalyItem(BaseModel):
    id: str
    txn_date: str
    description: str
    category: str
    amount_inr: float
    z_score: float
    baseline_median_inr: float
    explanation: str


class BusinessInsightsResponse(BaseModel):
    client_id: str
    window_days: int
    revenue_total_inr: float
    expense_total_inr: float
    operating_margin_pct: float
    monthly_trends: list[MonthlyTrendItem]
    top_cost_drivers: list[CostDriverItem]
    anomalies: list[SpendAnomalyItem]


# =============================================================================
# 4. Cash-Flow Forecast Contracts
# =============================================================================


class ForecastPoint(BaseModel):
    date: str
    projected_inflow_inr: float
    projected_outflow_inr: float
    projected_balance_inr: float
    lower_band_inr: float
    upper_band_inr: float
    shortfall_flag: bool


class WhatIfLever(BaseModel):
    lever_id: str
    label: str
    impact_on_min_balance_inr: float
    eliminates_shortfall: bool


class CashflowForecastResponse(BaseModel):
    client_id: str
    horizon_days: int
    generated_at: str
    current_balance_inr: float
    od_headroom_inr: float = 0.0
    min_projected_balance_inr: float
    shortfall_detected: bool
    shortfall_date: Optional[str] = None
    max_gap_inr: float
    confidence_pct: float
    points: list[ForecastPoint]
    assumptions: list[str]
    what_if_levers: list[WhatIfLever]


# =============================================================================
# 5. Universal Bank Statement Importer & Ledger Contracts
# =============================================================================


class StagedTransactionRow(BaseModel):
    staging_row_id: str
    source_row_index: Optional[int] = None
    is_user_added: bool = False
    selected: bool = True
    row_kind: Literal["TRANSACTION", "SUMMARY"] = "TRANSACTION"
    txn_date: str
    value_date: Optional[str] = None
    description: str
    counterparty: Optional[str] = None
    reference_no: Optional[str] = None
    direction: TransactionDirection
    amount: float = Field(ge=0)
    currency: SupportedCurrency = SupportedCurrency.INR
    fx_rate_to_inr: float = Field(default=1.0, gt=0)
    amount_inr: float = Field(ge=0)
    running_balance: Optional[float] = None
    category: str = TransactionCategory.OTHER_UNCATEGORIZED.value
    matched_invoice_id: Optional[str] = None
    matched_invoice_number: Optional[str] = None
    match_confidence: Optional[float] = None
    is_potential_duplicate: bool = False
    duplicate_of_txn_id: Optional[str] = None
    duplicate_reason: Optional[str] = None
    raw_extra_columns: dict[str, ScalarValue] = Field(default_factory=dict)
    custom_tags: list[str] = Field(default_factory=list)
    custom_metadata: dict[str, ScalarValue] = Field(default_factory=dict)
    validation_warnings: list[str] = Field(default_factory=list)


class StatementParseResponse(BaseModel):
    batch_id: str
    client_id: str
    account_id: str
    filename: str
    file_format: FileFormat
    detected_columns: list[str]
    total_rows_parsed: int
    potential_duplicates_count: int
    warnings: list[str] = Field(default_factory=list)
    rows: list[StagedTransactionRow]


class StatementSampleRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    account_id: str = ""


class StatementCommitRequest(BaseModel):
    batch_id: str
    client_id: str = DEFAULT_CLIENT_ID
    account_id: str
    rows: list[StagedTransactionRow]
    apply_auto_reconcile: bool = True


class StatementCommitResponse(BaseModel):
    batch_id: str
    status: BatchStatus
    committed_count: int
    user_added_count: int
    duplicates_included_count: int
    net_account_delta: float
    updated_account_balance: float
    reconciled_invoices_count: int
    committed_transaction_ids: list[str]
    agent_run_id: str
    audit_log_id: str


class StatementBatchSummary(BaseModel):
    id: str
    client_id: str
    account_id: Optional[str] = None
    filename: str
    file_format: FileFormat
    status: BatchStatus
    detected_columns: list[str]
    total_rows_parsed: int
    potential_duplicates_count: int
    committed_rows_count: int
    warnings: list[str]
    uploaded_by: str
    created_at: str
    committed_at: Optional[str] = None


class TransactionRecord(BaseModel):
    id: str
    client_id: str
    account_id: str
    batch_id: Optional[str] = None
    source_type: str
    source_row_index: Optional[int] = None
    is_user_added: bool
    txn_date: str
    value_date: Optional[str] = None
    description: str
    counterparty: Optional[str] = None
    reference_no: Optional[str] = None
    direction: TransactionDirection
    amount: float
    currency: SupportedCurrency
    fx_rate_to_inr: float
    amount_inr: float
    running_balance: Optional[float] = None
    category: str
    sub_category: Optional[str] = None
    reconciliation_status: ReconciliationStatus
    matched_invoice_id: Optional[str] = None
    dedup_fingerprint: str
    is_potential_duplicate: bool
    raw_extra_columns: dict[str, ScalarValue] = Field(default_factory=dict)
    custom_tags: list[str] = Field(default_factory=list)
    custom_metadata: dict[str, ScalarValue] = Field(default_factory=dict)
    notes: Optional[str] = None
    created_at: str


class TransactionsListResponse(BaseModel):
    total: int
    transactions: list[TransactionRecord]


class ManualTransactionEntry(BaseModel):
    txn_date: str
    value_date: Optional[str] = None
    description: str
    counterparty: Optional[str] = None
    reference_no: Optional[str] = None
    direction: TransactionDirection
    amount: float = Field(ge=0)
    currency: SupportedCurrency = SupportedCurrency.INR
    category: str = TransactionCategory.OTHER_UNCATEGORIZED.value
    matched_invoice_id: Optional[str] = None
    raw_extra_columns: dict[str, ScalarValue] = Field(default_factory=dict)
    custom_tags: list[str] = Field(default_factory=list)
    custom_metadata: dict[str, ScalarValue] = Field(default_factory=dict)
    notes: Optional[str] = None


class ManualTransactionBulkRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    account_id: str
    entries: list[ManualTransactionEntry] = Field(min_length=1)


class ManualTransactionBulkResponse(BaseModel):
    inserted_count: int
    transactions: list[TransactionRecord]
    updated_account_balance: float
    audit_log_id: str


class AutoReconcileRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID


class AutoReconcileMatch(BaseModel):
    transaction_id: str
    invoice_id: str
    invoice_number: str
    confidence: float
    match_reason: str


class AutoReconcileResponse(BaseModel):
    client_id: str
    matched_count: int
    suggested_count: int
    unmatched_count: int
    matches: list[AutoReconcileMatch]
    audit_log_id: str


# =============================================================================
# 6. Invoice Intelligence & OCR Contracts
# =============================================================================


class InvoiceLineItem(BaseModel):
    description: str
    quantity: float = 1.0
    unit_price: float = 0.0
    tax_pct: Optional[float] = None
    amount: float = 0.0


class InvoiceRecord(BaseModel):
    id: str
    client_id: str
    source_filename: Optional[str] = None
    file_sha256: Optional[str] = None
    doc_type: InvoiceDocType
    direction: InvoiceDirection
    invoice_number: str
    po_number: Optional[str] = None
    reference_invoice_number: Optional[str] = None
    counterparty_name: str
    counterparty_tax_id: Optional[str] = None
    issue_date: str
    original_date_raw: Optional[str] = None
    due_date: Optional[str] = None
    currency: SupportedCurrency
    subtotal_amount: float
    tax_amount: float
    gross_amount: float
    signed_amount: float
    fx_rate_to_inr: float
    signed_amount_inr: float
    paid_amount: float
    status: InvoiceStatus
    page_count: int
    pages_ocr_processed: int
    ocr_engine: OcrEngine
    ocr_confidence: float
    line_items: list[InvoiceLineItem] = Field(default_factory=list)
    extracted_fields: dict[str, Any] = Field(default_factory=dict)
    raw_ocr_text: Optional[str] = None
    warnings: list[str] = Field(default_factory=list)
    reconciled_txn_id: Optional[str] = None
    human_reviewed: bool = False
    created_at: str
    updated_at: str


class InvoicesListResponse(BaseModel):
    total: int
    invoices: list[InvoiceRecord]


class IngestSamplesRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    force: bool = False
    ocr_all_pages: bool = False


class IngestSamplesResponse(BaseModel):
    client_id: str
    processed_count: int
    skipped_existing_count: int
    total_elapsed_ms: int
    invoices: list[InvoiceRecord]


class InvoicePatchRequest(BaseModel):
    doc_type: Optional[InvoiceDocType] = None
    direction: Optional[InvoiceDirection] = None
    invoice_number: Optional[str] = None
    po_number: Optional[str] = None
    reference_invoice_number: Optional[str] = None
    counterparty_name: Optional[str] = None
    counterparty_tax_id: Optional[str] = None
    issue_date: Optional[str] = None
    due_date: Optional[str] = None
    currency: Optional[SupportedCurrency] = None
    subtotal_amount: Optional[float] = None
    tax_amount: Optional[float] = None
    gross_amount: Optional[float] = Field(default=None, ge=0)
    status: Optional[InvoiceStatus] = None
    line_items: Optional[list[InvoiceLineItem]] = None
    human_reviewed: Optional[bool] = True


class InvoiceReconcileRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    transaction_id: str
    matched_amount: Optional[float] = Field(default=None, gt=0)


class InvoiceReconcileResponse(BaseModel):
    invoice: InvoiceRecord
    transaction: TransactionRecord
    audit_log_id: str


# =============================================================================
# 7. FX Intelligence & Conversion Prediction Contracts
# =============================================================================


class FxRateOverviewItem(BaseModel):
    pair: str
    currency: SupportedCurrency
    spot_rate: float
    delta_24h_pct: float
    delta_7d_pct: float
    delta_30d_pct: float
    percentile_60d: float
    high_60d: float
    low_60d: float


class FxHoldingItem(BaseModel):
    id: str
    currency: SupportedCurrency
    held_amount: float
    holding_type: HoldingType
    avg_cost_rate_inr: Optional[float] = None
    target_conversion_rate: Optional[float] = None
    open_receivables_amount: float
    open_payables_amount: float
    net_exposure_amount: float
    spot_rate_to_base: float
    spot_value_base: float
    unrealized_pnl_base: Optional[float] = None
    notes: Optional[str] = None
    updated_at: str


class FxOverviewResponse(BaseModel):
    client_id: str
    base_currency: SupportedCurrency
    as_of_date: str
    data_source: FxDataSource
    rates: list[FxRateOverviewItem]
    holdings: list[FxHoldingItem]
    total_held_value_base: float
    total_net_exposure_base: float


class FxHoldingUpsertItem(BaseModel):
    currency: SupportedCurrency
    held_amount: float = Field(ge=0)
    holding_type: HoldingType = HoldingType.EEFC_OR_TREASURY
    avg_cost_rate_inr: Optional[float] = Field(default=None, gt=0)
    target_conversion_rate: Optional[float] = Field(default=None, gt=0)
    notes: Optional[str] = None


class FxHoldingsUpsertRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    items: list[FxHoldingUpsertItem] = Field(min_length=1)


class FxHoldingsUpsertResponse(BaseModel):
    client_id: str
    holdings: list[FxHoldingItem]
    total_held_value_base: float
    audit_log_id: str


class FxFeatureExplanation(BaseModel):
    feature: str
    impact_bps: float
    description: str


class FxNextDayPrediction(BaseModel):
    date: str
    predicted_rate: float
    lower_band: float
    upper_band: float
    direction: FxDirection
    model_confidence_pct: float
    expected_delta_bps: float
    feature_explanations: list[FxFeatureExplanation]


class FxTrajectoryPoint(BaseModel):
    date: str
    predicted_rate: float
    lower_band: float
    upper_band: float
    expected_converted_amount: float
    delta_vs_today_amount: float
    expected_converted_inr: float
    delta_vs_today_inr: float


class FxBestDayRecommendation(BaseModel):
    best_date: str
    day_offset: int
    predicted_rate: float
    action: FxActionRecommendation
    expected_gain_amount: float
    expected_gain_pct: float
    rationale: str


class FxSessionWindow(BaseModel):
    window_id: str
    label: str
    ist_range: str
    utc_range: str
    liquidity_grade: LiquidityGrade
    typical_spread_bps: float
    is_open_now: bool
    advisory_note: str


class FxSessionAdvisory(BaseModel):
    current_ist_time: str
    recommended_window_id: str
    recommended_window_label: str
    estimated_spread_savings_bps: float
    estimated_spread_savings_amount: float
    windows: list[FxSessionWindow]


class FxHistoricalPoint(BaseModel):
    date: str
    rate: float


class FxModelMetadata(BaseModel):
    algorithm: str
    model_version: str
    r2_walk_forward: float
    directional_accuracy_pct: float
    mae_bps: float
    data_source: FxDataSource
    training_points: int


class FxPredictionResponse(BaseModel):
    pair: str
    source_currency: SupportedCurrency
    target_currency: SupportedCurrency
    amount: float
    intent: FxIntent
    horizon_days: int
    spot_rate: float
    spot_date: str
    today_converted_amount: float
    next_day_prediction: FxNextDayPrediction
    trajectory: list[FxTrajectoryPoint]
    best_day_recommendation: FxBestDayRecommendation
    session_advisory: FxSessionAdvisory
    historical_series: list[FxHistoricalPoint]
    model_metadata: FxModelMetadata


class FxRefreshResponse(BaseModel):
    base_currency: SupportedCurrency
    synced_dates_count: int
    synced_rows_count: int
    latest_date: str
    data_source: FxDataSource


# =============================================================================
# 8. Working Capital & Bank RM Intelligence Contracts
# =============================================================================


class WorkingCapitalReferralRecord(BaseModel):
    id: str
    client_id: str
    estimated_gap_inr: float
    gap_peak_date: str
    recommended_facility: RecommendedFacility
    requested_amount_inr: float
    rationale: str
    supporting_metrics: dict[str, Any] = Field(default_factory=dict)
    status: ReferralStatus
    consent_id: Optional[str] = None
    msme_approved_by: Optional[str] = None
    msme_approved_at: Optional[str] = None
    assigned_rm_id: Optional[str] = None
    rm_notes: Optional[str] = None
    created_at: str
    updated_at: str


class WorkingCapitalGapResponse(BaseModel):
    client_id: str
    gap_30d_inr: float
    gap_30d_date: Optional[str] = None
    gap_180d_inr: float
    gap_180d_date: Optional[str] = None
    eligible_receivables_collateral_inr: float
    recommended_facility: RecommendedFacility
    recommended_amount_inr: float
    estimated_monthly_carrying_cost_inr: float
    rationale: str
    referrals: list[WorkingCapitalReferralRecord]


class WorkingCapitalReferralCreateRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    recommended_facility: Optional[RecommendedFacility] = None
    requested_amount_inr: Optional[float] = Field(default=None, gt=0)
    rationale: Optional[str] = None


class WorkingCapitalReferralApproveRequest(BaseModel):
    approved_by: str = DEFAULT_ACTOR_ID
    requested_amount_inr: Optional[float] = Field(default=None, gt=0)
    consent_duration_days: int = Field(default=90, ge=1, le=365)


class WorkingCapitalReferralDeclineRequest(BaseModel):
    reason: Optional[str] = None


class RmPortfolioClientItem(BaseModel):
    client_id: str
    business_name: str
    industry: str
    relationship_tier: RelationshipTier
    primary_rm_id: str
    primary_rm_name: str
    consent_status: Literal["ACTIVE", "REVOKED", "MISSING", "EXPIRED"]
    consent_id: Optional[str] = None
    health_score: Optional[int] = None
    risk_band: Optional[RiskBand] = None
    primary_bank_share_pct: Optional[float] = None
    total_cash_balance_inr: Optional[float] = None
    projected_30d_gap_inr: Optional[float] = None
    fx_exposure_inr: Optional[float] = None
    approved_referrals_count: int
    opportunity_signal: Optional[str] = None
    last_activity_at: str


class RmPortfolioResponse(BaseModel):
    rm_id: str
    total_clients: int
    consented_clients_count: int
    open_approved_referrals_count: int
    clients: list[RmPortfolioClientItem]


class RmClientBriefResponse(BaseModel):
    client_id: str
    business_name: str
    industry: str
    relationship_tier: RelationshipTier
    consent_id: str
    consent_scopes: list[ConsentScope]
    health_score: int
    risk_band: RiskBand
    primary_bank_share_pct: float
    annual_turnover_inr: float
    health_drivers: list[str]
    cashflow_pressure_summary: str
    fx_hedging_angle: str
    suggested_talking_points: list[str]
    approved_referrals: list[WorkingCapitalReferralRecord]
    raw_transactions: Optional[list[TransactionRecord]] = None
    raw_invoices: Optional[list[InvoiceRecord]] = None
    agent_run_id: str
    generated_at: str


class RmActionRequest(BaseModel):
    referral_id: str
    new_status: Literal["RM_IN_PROGRESS", "BANK_SANCTIONED", "BANK_CLOSED"]
    rm_notes: Optional[str] = None


class RmActionResponse(BaseModel):
    referral: WorkingCapitalReferralRecord
    audit_log_id: str


# =============================================================================
# 9. Governance, Consents, Agent Runs & Audit Logs
# =============================================================================


class ConsentRecord(BaseModel):
    id: str
    client_id: str
    grantee_role: GranteeRole
    purpose: str
    scopes: list[ConsentScope]
    status: ConsentStatus
    granted_by: str
    granted_at: str
    expires_at: str
    revoked_at: Optional[str] = None
    revocation_reason: Optional[str] = None


class ConsentCreateRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    grantee_role: GranteeRole = GranteeRole.BANK_RM
    purpose: str
    scopes: list[ConsentScope] = Field(min_length=1)
    duration_days: int = Field(default=90, ge=1, le=365)


class ConsentCreateResponse(BaseModel):
    consent: ConsentRecord
    audit_log_id: str


class ConsentRevokeRequest(BaseModel):
    reason: str = "Revoked by MSME owner"


class ConsentRevokeResponse(BaseModel):
    consent: ConsentRecord
    audit_log_id: str


class AgentRunRecord(BaseModel):
    id: str
    client_id: str
    agent_type: AgentType
    model_name: str
    model_version: str
    consent_id: Optional[str] = None
    input_summary: dict[str, Any] = Field(default_factory=dict)
    output_summary: dict[str, Any] = Field(default_factory=dict)
    confidence_score: Optional[float] = None
    explanation: str
    human_review_status: HumanReviewStatus
    latency_ms: int
    created_at: str


class AuditLogRecord(BaseModel):
    id: str
    client_id: str
    actor_id: str
    actor_role: ActorRole
    action: str
    resource_type: str
    resource_id: Optional[str] = None
    consent_id: Optional[str] = None
    outcome: AuditOutcome
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: str


class FactoryResetRequest(BaseModel):
    confirm: bool = False
    clear_fx_cache: bool = False


class FactoryResetResponse(BaseModel):
    status: str
    cleared_tables: dict[str, int]
    removed_upload_files: int
    fx_cache_cleared: bool
    reset_at: str


# =============================================================================
# 10. AI CFO Assistant Contracts
# =============================================================================


class AssistantQueryRequest(BaseModel):
    client_id: str = DEFAULT_CLIENT_ID
    question: str = Field(min_length=1)
    mode: str = "MSME"
    use_llm: bool = True


class AssistantQueryResponse(BaseModel):
    answer: str
    citations: list[dict[str, Any]] = Field(default_factory=list)
    data_points_used: dict[str, Any] = Field(default_factory=dict)
    confidence_note: str
    model_used: str = "deterministic-cfo-engine"
    agent_run_id: str


# =============================================================================
# 11. Enterprise Authentication & Session Contracts
# =============================================================================


class RegisterRequest(BaseModel):
    email: str = Field(min_length=3)
    full_name: str = Field(min_length=1)
    password: str = Field(min_length=6)
    role: ActorRole = ActorRole.MSME_OWNER
    client_id: str = DEFAULT_CLIENT_ID


class LoginRequest(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=1)


class UserProfile(BaseModel):
    id: str
    email: str
    full_name: str
    role: ActorRole
    client_id: str
    is_active: bool
    created_at: str


class UserProfileUpdateRequest(BaseModel):
    full_name: str = Field(min_length=1)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: str
    user: UserProfile


class LogoutResponse(BaseModel):
    logged_out: bool
    message: str
