"""Cockpit summary, AR/AP ageing, business anomaly insights, working capital referrals, and Bank RM intelligence."""

from __future__ import annotations

import json
import sqlite3
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

import numpy as np

from db import tx
from models import (
    ActorRole,
    AgeingBuckets,
    AgentType,
    ArApAgeingResponse,
    ArApPriorityItem,
    AuditOutcome,
    BusinessInsightsResponse,
    CockpitSummaryResponse,
    ConsentScope,
    CostDriverItem,
    Forecast30dAlert,
    InvoiceDirection,
    InvoiceRecord,
    MonthlyTrendItem,
    Period30dSummary,
    RecommendedFacility,
    ReferralStatus,
    RelationshipTier,
    RiskBand,
    RmActionRequest,
    RmActionResponse,
    RmClientBriefResponse,
    RmPortfolioClientItem,
    RmPortfolioResponse,
    SpendAnomalyItem,
    SupportedCurrency,
    TransactionRecord,
    WorkingCapitalGapResponse,
    WorkingCapitalReferralApproveRequest,
    WorkingCapitalReferralCreateRequest,
    WorkingCapitalReferralDeclineRequest,
    WorkingCapitalReferralRecord,
)
from services.forecast_service import compute_cashflow_forecast
from services.fx_service import get_fx_overview, get_rate_to_inr
from services.governance_service import (
    ActorContext,
    ApiError,
    check_active_consent,
    log_agent_run,
    log_audit,
    new_id,
    require_active_consent,
    utcnow_iso,
)
from services.llm_service import generate_grounded_completion
from services.ocr_service import row_to_invoice
from services.reconciliation_service import list_accounts, row_to_transaction

REVENUE_CATEGORIES = {"REVENUE_SALES", "EXPORT_RECEIPT"}


def _row_to_referral(r: sqlite3.Row) -> WorkingCapitalReferralRecord:
    return WorkingCapitalReferralRecord(
        id=r["id"],
        client_id=r["client_id"],
        estimated_gap_inr=float(r["estimated_gap_inr"]),
        gap_peak_date=r["gap_peak_date"],
        recommended_facility=RecommendedFacility(r["recommended_facility"]),
        requested_amount_inr=float(r["requested_amount_inr"]),
        rationale=r["rationale"],
        supporting_metrics=json.loads(r["supporting_metrics_json"] or "{}"),
        status=ReferralStatus(r["status"]),
        consent_id=r["consent_id"],
        msme_approved_by=r["msme_approved_by"],
        msme_approved_at=r["msme_approved_at"],
        assigned_rm_id=r["assigned_rm_id"],
        rm_notes=r["rm_notes"],
        created_at=r["created_at"],
        updated_at=r["updated_at"],
    )


def get_ar_ap_ageing(
    conn: sqlite3.Connection,
    client_id: str,
    direction: str = "ALL",
) -> ArApAgeingResponse:
    """Compute AR/AP ageing buckets (0-30, 31-60, 61-90, 90+) and prioritized collection queue."""
    today = date.today()
    dir_filter = direction.strip().upper()
    rows = conn.execute(
        """
        SELECT * FROM invoices
        WHERE client_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')
        ORDER BY due_date ASC
        """,
        (client_id,),
    ).fetchall()

    ar = [0.0, 0.0, 0.0, 0.0]
    ap = [0.0, 0.0, 0.0, 0.0]
    queue: list[ArApPriorityItem] = []

    for r in rows:
        inv_dir = r["direction"]
        if dir_filter in ("RECEIVABLE", "PAYABLE") and inv_dir != dir_filter:
            continue

        fx_rate = get_rate_to_inr(conn, r["currency"]) or float(r["fx_rate_to_inr"] or 1.0)
        if r["doc_type"] == "CREDIT_NOTE":
            rem_ccy = float(r["signed_amount"]) + float(r["paid_amount"])
        else:
            rem_ccy = max(0.0, float(r["gross_amount"]) - float(r["paid_amount"]))

        rem_inr = round(rem_ccy * fx_rate, 2)
        if abs(rem_inr) <= 0.01:
            continue

        due_str = r["due_date"] or r["issue_date"]
        try:
            due_dt = date.fromisoformat(due_str)
            days_overdue = max(0, (today - due_dt).days)
        except ValueError:
            days_overdue = 0

        if days_overdue <= 30:
            b_idx = 0
        elif days_overdue <= 60:
            b_idx = 1
        elif days_overdue <= 90:
            b_idx = 2
        else:
            b_idx = 3

        target_buckets = ar if inv_dir == "RECEIVABLE" else ap
        target_buckets[b_idx] += rem_inr

        if inv_dir == "RECEIVABLE":
            action = "ESCALATE_COLLECTION" if days_overdue > 30 else ("SEND_PAYMENT_REMINDER" if days_overdue > 0 else "TRACK_UPCOMING")
        else:
            action = "APPLY_CREDIT_MEMO" if r["doc_type"] == "CREDIT_NOTE" else ("SETTLE_OVERDUE_BILL" if days_overdue > 0 else "SCHEDULE_PAYMENT")

        queue.append(
            ArApPriorityItem(
                invoice_id=r["id"],
                invoice_number=r["invoice_number"],
                direction=InvoiceDirection(inv_dir),
                counterparty_name=r["counterparty_name"],
                currency=SupportedCurrency(r["currency"]),
                outstanding_amount=round(rem_ccy, 2),
                outstanding_inr=rem_inr,
                due_date=r["due_date"],
                days_overdue=days_overdue,
                priority_action=action,
            )
        )

    queue.sort(key=lambda item: (item.days_overdue, abs(item.outstanding_inr)), reverse=True)

    def _mk_buckets(vals: list[float]) -> AgeingBuckets:
        b0, b1, b2, b3 = (round(v, 2) for v in vals)
        return AgeingBuckets(
            current_0_30=b0,
            days_31_60=b1,
            days_61_90=b2,
            days_90_plus=b3,
            total=round(b0 + b1 + b2 + b3, 2),
        )

    return ArApAgeingResponse(
        client_id=client_id,
        as_of_date=today.isoformat(),
        receivables_buckets=_mk_buckets(ar),
        payables_buckets=_mk_buckets(ap),
        priority_queue=queue[:25],
    )


def get_business_insights(
    conn: sqlite3.Connection,
    client_id: str,
    days: int = 90,
    log_run: bool = False,
) -> BusinessInsightsResponse:
    """Compute trailing revenue/expense margins, top cost drivers, and robust Z-score spend anomalies."""
    t0 = time.perf_counter()
    win_days = max(7, min(int(days), 365))
    today = date.today()
    cutoff = (today - timedelta(days=win_days)).isoformat()

    rows = conn.execute(
        """
        SELECT id, txn_date, description, direction, amount_inr, category
        FROM bank_transactions
        WHERE client_id = ? AND txn_date >= ?
        ORDER BY txn_date ASC
        """,
        (client_id, cutoff),
    ).fetchall()

    rev_total = 0.0
    exp_total = 0.0
    monthly_rev: dict[str, float] = defaultdict(float)
    monthly_exp: dict[str, float] = defaultdict(float)
    cost_by_cat: dict[str, float] = defaultdict(float)
    outflows_by_cat: dict[str, list[sqlite3.Row]] = defaultdict(list)

    for r in rows:
        amt = float(r["amount_inr"])
        month_key = r["txn_date"][:7]
        if r["direction"] == "credit" and (r["category"] in REVENUE_CATEGORIES or r["category"] == "OTHER_UNCATEGORIZED"):
            rev_total += amt
            monthly_rev[month_key] += amt
        elif r["direction"] == "debit":
            exp_total += amt
            monthly_exp[month_key] += amt
            cost_by_cat[r["category"]] += amt
            outflows_by_cat[r["category"]].append(r)

    margin_pct = round(((rev_total - exp_total) / rev_total) * 100.0, 2) if rev_total > 0 else 0.0

    months = sorted(set(monthly_rev.keys()) | set(monthly_exp.keys()))
    trends: list[MonthlyTrendItem] = []
    for m in months:
        mr = round(monthly_rev.get(m, 0.0), 2)
        me = round(monthly_exp.get(m, 0.0), 2)
        mp = round(((mr - me) / mr) * 100.0, 2) if mr > 0 else 0.0
        trends.append(MonthlyTrendItem(month=m, revenue_inr=mr, expense_inr=me, margin_pct=mp))

    cost_drivers: list[CostDriverItem] = []
    for cat, amt in sorted(cost_by_cat.items(), key=lambda kv: kv[1], reverse=True):
        share = round((amt / exp_total) * 100.0, 1) if exp_total > 0 else 0.0
        cost_drivers.append(CostDriverItem(category=cat, amount_inr=round(amt, 2), share_pct=share))

    # Robust Z-score anomaly detector per expense category
    anomalies: list[SpendAnomalyItem] = []
    for cat, cat_rows in outflows_by_cat.items():
        if len(cat_rows) < 4:
            continue
        vals = np.array([float(r["amount_inr"]) for r in cat_rows], dtype=float)
        med = float(np.median(vals))
        mad = float(np.median(np.abs(vals - med)))
        std = float(np.std(vals, ddof=1)) if len(vals) > 1 else 0.0

        for r in cat_rows:
            x = float(r["amount_inr"])
            if x <= 25000.0:
                continue
            if mad > 1e-6:
                z = 0.6745 * (x - med) / mad
            elif std > 1e-6:
                z = (x - float(np.mean(vals))) / std
            else:
                z = 0.0

            if z > 2.2:
                ratio = x / max(med, 1.0)
                anomalies.append(
                    SpendAnomalyItem(
                        id=f"anom_{r['id']}",
                        txn_date=r["txn_date"],
                        description=r["description"],
                        category=cat,
                        amount_inr=round(x, 2),
                        z_score=round(z, 2),
                        baseline_median_inr=round(med, 2),
                        explanation=(
                            f"Outflow is {ratio:.2f}x the {win_days}-day {cat} median "
                            f"(INR {med:,.0f}, robust Z = {z:.2f})."
                        ),
                    )
                )

    anomalies.sort(key=lambda a: a.z_score, reverse=True)

    if log_run and client_id:
        latency_ms = int((time.perf_counter() - t0) * 1000)
        with tx(conn):
            log_agent_run(
                conn,
                client_id=client_id,
                agent_type=AgentType.BUSINESS_INSIGHTS,
                model_name="RobustMAD-ZScore-Insights",
                model_version="v1.0",
                input_summary={"window_days": win_days, "transactions_analyzed": len(rows)},
                output_summary={
                    "operating_margin_pct": margin_pct,
                    "anomalies_count": len(anomalies),
                },
                confidence_score=0.92,
                explanation=f"Detected {len(anomalies)} spend anomalie(s) over {win_days}d window; margin {margin_pct:.1f}%.",
                latency_ms=latency_ms,
            )

    return BusinessInsightsResponse(
        client_id=client_id,
        window_days=win_days,
        revenue_total_inr=round(rev_total, 2),
        expense_total_inr=round(exp_total, 2),
        operating_margin_pct=margin_pct,
        monthly_trends=trends,
        top_cost_drivers=cost_drivers,
        anomalies=anomalies,
    )


def get_cockpit_summary(
    conn: sqlite3.Connection,
    client_id: str,
    base: str = "INR",
) -> CockpitSummaryResponse:
    """Aggregate live multi-account cash, 30d cashflow alert, AR/AP, FX exposure & recommendations."""
    client_row = conn.execute(
        "SELECT business_name, primary_bank_share_pct FROM rm_clients WHERE client_id = ?",
        (client_id,),
    ).fetchone()
    biz_name = (
        client_row["business_name"]
        if client_row
        else (client_id.strip() if client_id and client_id.strip() else "Unconfigured Organization")
    )
    primary_share = float(client_row["primary_bank_share_pct"]) if client_row else 0.0

    accounts = list_accounts(conn, client_id)
    total_cash_inr = round(sum(a.balance_inr for a in accounts), 2)
    od_headroom_inr = round(sum(a.od_limit * get_rate_to_inr(conn, a.currency.value) for a in accounts), 2)

    cutoff_30 = (date.today() - timedelta(days=30)).isoformat()
    txns_30 = conn.execute(
        """
        SELECT direction, amount_inr FROM bank_transactions
        WHERE client_id = ? AND txn_date >= ?
        """,
        (client_id, cutoff_30),
    ).fetchall()
    inflows_30 = round(sum(float(t["amount_inr"]) for t in txns_30 if t["direction"] == "credit"), 2)
    outflows_30 = round(sum(float(t["amount_inr"]) for t in txns_30 if t["direction"] == "debit"), 2)

    fc_30 = compute_cashflow_forecast(conn, client_id=client_id, horizon_days=30, log_run=False)
    ageing = get_ar_ap_ageing(conn, client_id, direction="ALL")
    insights = get_business_insights(conn, client_id, days=90, log_run=False)
    fx_ov = get_fx_overview(conn, client_id, base_currency="INR")

    recs: list[str] = []
    if ageing.priority_queue:
        top_ar = next((item for item in ageing.priority_queue if item.direction == InvoiceDirection.RECEIVABLE), None)
        if top_ar:
            recs.append(
                f"Collect overdue {top_ar.currency.value} {top_ar.outstanding_amount:,.2f} invoice "
                f"{top_ar.invoice_number} ({top_ar.counterparty_name}) to add INR {top_ar.outstanding_inr:,.0f} liquidity."
            )
    if fc_30.shortfall_detected:
        recs.append(
            f"Projected cash gap of INR {fc_30.max_gap_inr:,.0f} on {fc_30.shortfall_date}; "
            f"review overdue receivables or stage an OD enhancement brief."
        )
    if fx_ov.total_held_value_base > 0:
        recs.append(
            "Use India Onshore Peak (09:30–16:30 IST) for USD/EUR/GBP conversions to save ~58 bps vs off-hours spreads."
        )
    if insights.anomalies:
        top_anom = insights.anomalies[0]
        recs.append(
            f"Review high-Z-score spend anomaly ({top_anom.description[:32]}, INR {top_anom.amount_inr:,.0f}, Z={top_anom.z_score})."
        )

    open_ar = ageing.receivables_buckets.total
    open_ap = ageing.payables_buckets.total
    net_burn = round(max(0.0, outflows_30 - inflows_30), 2)
    runway_months = round((total_cash_inr + od_headroom_inr) / net_burn, 1) if net_burn > 0 else None
    rev_90 = insights.revenue_total_inr
    exp_90 = insights.expense_total_inr
    dso_days = round((open_ar / rev_90) * 90.0, 1) if rev_90 > 0 else 0.0
    dpo_days = round((open_ap / exp_90) * 90.0, 1) if exp_90 > 0 else 0.0
    ccc_days = round(dso_days - dpo_days, 1)

    return CockpitSummaryResponse(
        client_id=client_id,
        business_name=biz_name,
        base_currency=SupportedCurrency(base.upper()),
        total_cash_balance_inr=total_cash_inr,
        available_od_headroom_inr=od_headroom_inr,
        accounts=accounts,
        period_30d=Period30dSummary(
            inflows_inr=inflows_30,
            outflows_inr=outflows_30,
            net_cashflow_inr=round(inflows_30 - outflows_30, 2),
            transaction_count=len(txns_30),
        ),
        forecast_30d_alert=Forecast30dAlert(
            has_shortfall=fc_30.shortfall_detected,
            shortfall_date=fc_30.shortfall_date,
            projected_gap_inr=fc_30.max_gap_inr,
            confidence_pct=fc_30.confidence_pct,
        ),
        open_receivables_inr=ageing.receivables_buckets.total,
        open_payables_inr=ageing.payables_buckets.total,
        fx_holdings_total_inr=fx_ov.total_held_value_base,
        primary_bank_share_pct=primary_share,
        recent_anomalies_count=len(insights.anomalies),
        top_recommendations=recs[:4],
        net_burn_inr=net_burn,
        runway_months=runway_months,
        dso_days=dso_days,
        dpo_days=dpo_days,
        ccc_days=ccc_days,
    )


def get_working_capital_gap(conn: sqlite3.Connection, client_id: str) -> WorkingCapitalGapResponse:
    """Compute 30d & 180d cash gaps, eligible AR collateral, and list existing referrals."""
    fc_30 = compute_cashflow_forecast(conn, client_id=client_id, horizon_days=30, log_run=False)
    fc_180 = compute_cashflow_forecast(conn, client_id=client_id, horizon_days=180, log_run=False)
    ageing = get_ar_ap_ageing(conn, client_id)

    eligible_ar = round(
        (ageing.receivables_buckets.current_0_30 + ageing.receivables_buckets.days_31_60) * 0.80,
        2,
    )
    peak_gap = max(fc_30.max_gap_inr, fc_180.max_gap_inr)
    if peak_gap == 0.0 and eligible_ar == 0.0:
        recommended_amt = 0.0
        monthly_cost = 0.0
        facility = RecommendedFacility.OVERDRAFT_ENHANCEMENT
        rationale = (
            "No working-capital gap projected and no open receivables recorded yet. "
            "Add bank accounts, statements, or invoices to evaluate credit headroom."
        )
    elif peak_gap == 0.0:
        recommended_amt = 0.0
        monthly_cost = 0.0
        facility = RecommendedFacility.INVOICE_DISCOUNTING
        rationale = (
            f"No 30d/180d cash deficit projected. INR {eligible_ar:,.0f} in eligible <=60d receivables "
            f"is available if optional Invoice Discounting liquidity is desired."
        )
    else:
        recommended_amt = round(max(peak_gap * 1.2, 250000.0), -3)
        if eligible_ar >= recommended_amt * 0.9:
            facility = RecommendedFacility.INVOICE_DISCOUNTING
            rationale = (
                f"30d/180d peak cash deficit of INR {peak_gap:,.0f} is backed by INR {eligible_ar:,.0f} "
                f"in eligible <=60d receivables collateral; Invoice Discounting minimizes interest cost."
            )
        else:
            facility = RecommendedFacility.OVERDRAFT_ENHANCEMENT
            rationale = (
                f"Temporary working-capital gap of INR {peak_gap:,.0f} detected; a 20%-buffered "
                f"Overdraft Enhancement of INR {recommended_amt:,.0f} preserves supplier payment continuity."
            )
        monthly_cost = round(recommended_amt * 0.105 / 12.0, 2)
    ref_rows = conn.execute(
        """
        SELECT * FROM working_capital_referrals
        WHERE client_id = ?
        ORDER BY created_at DESC, rowid DESC
        """,
        (client_id,),
    ).fetchall()

    return WorkingCapitalGapResponse(
        client_id=client_id,
        gap_30d_inr=fc_30.max_gap_inr,
        gap_30d_date=fc_30.shortfall_date,
        gap_180d_inr=fc_180.max_gap_inr,
        gap_180d_date=fc_180.shortfall_date,
        eligible_receivables_collateral_inr=eligible_ar,
        recommended_facility=facility,
        recommended_amount_inr=recommended_amt,
        estimated_monthly_carrying_cost_inr=monthly_cost,
        rationale=rationale,
        referrals=[_row_to_referral(r) for r in ref_rows],
    )


def create_working_capital_referral(
    conn: sqlite3.Connection,
    req: WorkingCapitalReferralCreateRequest,
    actor: ActorContext,
) -> WorkingCapitalReferralRecord:
    """Create a DRAFT_SUGGESTION working-capital referral backed by WC_GAP_ADVISOR telemetry."""
    t0 = time.perf_counter()
    cid = (req.client_id or actor.client_id).strip()
    if not cid:
        raise ApiError(
            status_code=400,
            code="CLIENT_REQUIRED",
            message="client_id is required to create a working-capital referral.",
            request_id=actor.request_id,
        )
    gap_info = get_working_capital_gap(conn, cid)
    ref_id = new_id("ref")
    now_iso = utcnow_iso()

    client_row = conn.execute(
        "SELECT primary_rm_id FROM rm_clients WHERE client_id = ?",
        (cid,),
    ).fetchone()
    if not client_row:
        raise ApiError(
            status_code=404,
            code="CLIENT_NOT_FOUND",
            message=f"Client '{cid}' not found.",
            request_id=actor.request_id,
        )

    facility = req.recommended_facility or gap_info.recommended_facility
    req_amt = (
        float(req.requested_amount_inr)
        if req.requested_amount_inr is not None
        else float(gap_info.recommended_amount_inr)
    )
    if req_amt <= 0:
        raise ApiError(
            status_code=400,
            code="INVALID_REFERRAL_AMOUNT",
            message="No projected working-capital deficit detected; provide a positive requested_amount_inr.",
            request_id=actor.request_id,
        )
    rationale = req.rationale or gap_info.rationale
    peak_gap = max(gap_info.gap_30d_inr, gap_info.gap_180d_inr)
    peak_date = gap_info.gap_30d_date or gap_info.gap_180d_date or (date.today() + timedelta(days=28)).isoformat()
    metrics = {
        "gap_30d_inr": gap_info.gap_30d_inr,
        "gap_180d_inr": gap_info.gap_180d_inr,
        "eligible_receivables_collateral_inr": gap_info.eligible_receivables_collateral_inr,
        "estimated_monthly_carrying_cost_inr": gap_info.estimated_monthly_carrying_cost_inr,
    }

    with tx(conn):
        conn.execute(
            """
            INSERT INTO working_capital_referrals (
                id, client_id, estimated_gap_inr, gap_peak_date, recommended_facility,
                requested_amount_inr, rationale, supporting_metrics_json, status,
                consent_id, msme_approved_by, msme_approved_at, assigned_rm_id,
                rm_notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT_SUGGESTION', NULL, NULL, NULL, ?, NULL, ?, ?)
            """,
            (
                ref_id,
                cid,
                peak_gap,
                peak_date,
                facility.value,
                req_amt,
                rationale,
                json.dumps(metrics),
                client_row["primary_rm_id"],
                now_iso,
                now_iso,
            ),
        )
        latency_ms = int((time.perf_counter() - t0) * 1000)
        log_agent_run(
            conn,
            client_id=cid,
            agent_type=AgentType.WC_GAP_ADVISOR,
            model_name="WorkingCapitalGapAdvisor",
            model_version="v1.0",
            input_summary={"gap_30d_inr": gap_info.gap_30d_inr, "eligible_ar_inr": gap_info.eligible_receivables_collateral_inr},
            output_summary={"referral_id": ref_id, "facility": facility.value, "requested_amount_inr": req_amt},
            confidence_score=0.87,
            explanation=rationale,
            latency_ms=latency_ms,
        )
        log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="WC_REFERRAL_DRAFT",
            resource_type="working_capital_referral",
            resource_id=ref_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"facility": facility.value, "requested_amount_inr": req_amt},
        )

    row = conn.execute("SELECT * FROM working_capital_referrals WHERE id = ?", (ref_id,)).fetchone()
    return _row_to_referral(row)


def approve_working_capital_referral(
    conn: sqlite3.Connection,
    referral_id: str,
    req: WorkingCapitalReferralApproveRequest,
    actor: ActorContext,
) -> WorkingCapitalReferralRecord:
    """Explicit MSME_OWNER approval: creates/links ACTIVE BANK_RM consent and transitions to SENT_TO_RM."""
    row = conn.execute("SELECT * FROM working_capital_referrals WHERE id = ?", (referral_id,)).fetchone()
    if not row:
        raise ApiError(
            status_code=404,
            code="REFERRAL_NOT_FOUND",
            message=f"Referral '{referral_id}' not found.",
            request_id=actor.request_id,
        )
    if row["status"] not in ("DRAFT_SUGGESTION", "MSME_APPROVED"):
        raise ApiError(
            status_code=400,
            code="INVALID_REFERRAL_TRANSITION",
            message=f"Referral '{referral_id}' in status '{row['status']}' cannot be approved.",
            request_id=actor.request_id,
        )

    client_id = row["client_id"]
    now = datetime.now(timezone.utc)
    now_iso = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    expires_at = (now + timedelta(days=req.consent_duration_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    req_amt = float(req.requested_amount_inr or row["requested_amount_inr"])

    required_scopes = [
        ConsentScope.SUMMARY_KPI.value,
        ConsentScope.CASHFLOW_FORECAST.value,
        ConsentScope.WORKING_CAPITAL_SIGNAL.value,
    ]

    with tx(conn):
        consent_id = new_id("cons")
        conn.execute(
            """
            INSERT INTO consents (
                id, client_id, grantee_role, purpose, scopes_json,
                status, granted_by, granted_at, expires_at, revoked_at, revocation_reason
            ) VALUES (?, ?, 'BANK_RM', ?, ?, 'ACTIVE', ?, ?, ?, NULL, NULL)
            """,
            (
                consent_id,
                client_id,
                f"Working-capital referral review ({row['recommended_facility']})",
                json.dumps(required_scopes),
                req.approved_by or actor.actor_id,
                now_iso,
                expires_at,
            ),
        )
        log_audit(
            conn,
            client_id=client_id,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="CONSENT_GRANT",
            resource_type="consent",
            resource_id=consent_id,
            consent_id=consent_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"scopes": required_scopes, "referral_id": referral_id},
        )
        conn.execute(
            """
            UPDATE working_capital_referrals
            SET status = 'SENT_TO_RM',
                requested_amount_inr = ?,
                consent_id = ?,
                msme_approved_by = ?,
                msme_approved_at = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (req_amt, consent_id, req.approved_by or actor.actor_id, now_iso, now_iso, referral_id),
        )
        log_audit(
            conn,
            client_id=client_id,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="WC_REFERRAL_APPROVE",
            resource_type="working_capital_referral",
            resource_id=referral_id,
            consent_id=consent_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"requested_amount_inr": req_amt, "new_status": "SENT_TO_RM"},
        )

    updated = conn.execute("SELECT * FROM working_capital_referrals WHERE id = ?", (referral_id,)).fetchone()
    return _row_to_referral(updated)


def decline_working_capital_referral(
    conn: sqlite3.Connection,
    referral_id: str,
    req: WorkingCapitalReferralDeclineRequest,
    actor: ActorContext,
) -> WorkingCapitalReferralRecord:
    """Decline a working-capital referral suggestion by the MSME."""
    row = conn.execute("SELECT * FROM working_capital_referrals WHERE id = ?", (referral_id,)).fetchone()
    if not row:
        raise ApiError(
            status_code=404,
            code="REFERRAL_NOT_FOUND",
            message=f"Referral '{referral_id}' not found.",
            request_id=actor.request_id,
        )
    now_iso = utcnow_iso()
    with tx(conn):
        conn.execute(
            "UPDATE working_capital_referrals SET status = 'DECLINED_BY_MSME', rm_notes = COALESCE(?, rm_notes), updated_at = ? WHERE id = ?",
            (req.reason, now_iso, referral_id),
        )
        log_audit(
            conn,
            client_id=row["client_id"],
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="WC_REFERRAL_DECLINE",
            resource_type="working_capital_referral",
            resource_id=referral_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"reason": req.reason},
        )
    updated = conn.execute("SELECT * FROM working_capital_referrals WHERE id = ?", (referral_id,)).fetchone()
    return _row_to_referral(updated)


# =============================================================================
# Bank RM Workspace (Consent-Gated)
# =============================================================================


def get_rm_portfolio(
    conn: sqlite3.Connection,
    rm_id: Optional[str] = "ALL",
    actor: Optional[ActorContext] = None,
) -> RmPortfolioResponse:
    """List RM portfolio clients, strictly redacting financial metrics when BANK_RM consent is not ACTIVE."""
    effective_rm_id = (rm_id or "").strip() or "ALL"
    clients_rows = conn.execute(
        """
        SELECT * FROM rm_clients
        WHERE ? = 'ALL' OR primary_rm_id = ?
        ORDER BY health_score ASC
        """,
        (effective_rm_id, effective_rm_id),
    ).fetchall()

    items: list[RmPortfolioClientItem] = []
    consented_count = 0
    total_approved_refs = 0

    for c in clients_rows:
        cid = c["client_id"]
        consent, status_label, latest_id = check_active_consent(
            conn, client_id=cid, grantee_role="BANK_RM", required_scope="SUMMARY_KPI"
        )
        ref_row = conn.execute(
            """
            SELECT COUNT(*) AS cnt FROM working_capital_referrals
            WHERE client_id = ? AND status IN ('SENT_TO_RM', 'RM_IN_PROGRESS', 'BANK_SANCTIONED')
            """,
            (cid,),
        ).fetchone()
        approved_cnt = int(ref_row["cnt"]) if ref_row else 0
        total_approved_refs += approved_cnt

        if consent is not None:
            consented_count += 1
            accts = list_accounts(conn, cid)
            cash_inr = round(sum(a.balance_inr for a in accts), 2)
            fc = compute_cashflow_forecast(conn, client_id=cid, horizon_days=30, log_run=False)
            fx_ov = get_fx_overview(conn, cid, base_currency="INR")
            signal = (
                f"30d gap INR {fc.max_gap_inr:,.0f} — {approved_cnt} customer-approved referral(s)"
                if fc.shortfall_detected
                else (f"Active FX exposure INR {fx_ov.total_net_exposure_base:,.0f}" if fx_ov.total_net_exposure_base > 0 else "Healthy liquidity profile")
            )
            items.append(
                RmPortfolioClientItem(
                    client_id=cid,
                    business_name=c["business_name"],
                    industry=c["industry"],
                    relationship_tier=RelationshipTier(c["relationship_tier"]),
                    primary_rm_id=c["primary_rm_id"],
                    primary_rm_name=c["primary_rm_name"],
                    consent_status="ACTIVE",
                    consent_id=consent.id,
                    health_score=int(c["health_score"]),
                    risk_band=RiskBand(c["risk_band"]),
                    primary_bank_share_pct=float(c["primary_bank_share_pct"]),
                    total_cash_balance_inr=cash_inr,
                    projected_30d_gap_inr=fc.max_gap_inr,
                    fx_exposure_inr=fx_ov.total_net_exposure_base,
                    approved_referrals_count=approved_cnt,
                    opportunity_signal=signal,
                    last_activity_at=c["last_activity_at"],
                )
            )
        else:
            # Strict Consent Redaction: ALL financial metrics nulled when consent is missing/revoked/expired!
            items.append(
                RmPortfolioClientItem(
                    client_id=cid,
                    business_name=c["business_name"],
                    industry=c["industry"],
                    relationship_tier=RelationshipTier(c["relationship_tier"]),
                    primary_rm_id=c["primary_rm_id"],
                    primary_rm_name=c["primary_rm_name"],
                    consent_status=status_label,  # type: ignore[arg-type]
                    consent_id=latest_id,
                    health_score=None,
                    risk_band=None,
                    primary_bank_share_pct=None,
                    total_cash_balance_inr=None,
                    projected_30d_gap_inr=None,
                    fx_exposure_inr=None,
                    approved_referrals_count=approved_cnt,
                    opportunity_signal=None,
                    last_activity_at=c["last_activity_at"],
                )
            )

    if actor is not None:
        with tx(conn):
            log_audit(
                conn,
                client_id=actor.client_id,
                actor_id=actor.actor_id,
                actor_role=actor.actor_role,
                action="RM_PORTFOLIO_VIEW",
                resource_type="rm_portfolio",
                resource_id=effective_rm_id,
                outcome=AuditOutcome.SUCCESS,
                metadata={"total_clients": len(items), "consented_clients": consented_count},
            )

    return RmPortfolioResponse(
        rm_id=effective_rm_id,
        total_clients=len(items),
        consented_clients_count=consented_count,
        open_approved_referrals_count=total_approved_refs,
        clients=items,
    )


def get_rm_client_brief(
    conn: sqlite3.Connection,
    client_id: str,
    actor: ActorContext,
    *,
    use_llm: bool = True,
) -> RmClientBriefResponse:
    """Generate/fetch consent-gated RM conversation brief; strictly enforces ACTIVE consent."""
    t0 = time.perf_counter()
    c_row = conn.execute("SELECT * FROM rm_clients WHERE client_id = ?", (client_id,)).fetchone()
    if not c_row:
        raise ApiError(
            status_code=404,
            code="CLIENT_NOT_FOUND",
            message=f"Client '{client_id}' not found.",
            request_id=actor.request_id,
        )

    # Synchronous consent gate — immediately returns 403 CONSENT_REVOKED / CONSENT_REQUIRED & logs DENIED
    consent = require_active_consent(
        conn,
        client_id=client_id,
        grantee_role="BANK_RM",
        required_scope="SUMMARY_KPI",
        actor=actor,
        action="RM_BRIEF_VIEW",
        resource_type="rm_client_brief",
    )

    scopes = set(consent.scopes)
    fc_30 = compute_cashflow_forecast(conn, client_id=client_id, horizon_days=30, log_run=False)
    ageing = get_ar_ap_ageing(conn, client_id)
    fx_ov = get_fx_overview(conn, client_id, base_currency="INR")
    insights = get_business_insights(conn, client_id, days=90, log_run=False)

    ref_rows = conn.execute(
        """
        SELECT * FROM working_capital_referrals
        WHERE client_id = ? AND status IN ('SENT_TO_RM', 'RM_IN_PROGRESS', 'BANK_SANCTIONED')
        ORDER BY updated_at DESC
        """,
        (client_id,),
    ).fetchall()
    approved_refs = [_row_to_referral(r) for r in ref_rows]

    health_drivers = [
        f"Operating margin over trailing 90d: {insights.operating_margin_pct:.1f}%",
        f"Open AR: INR {ageing.receivables_buckets.total:,.0f} | Open AP: INR {ageing.payables_buckets.total:,.0f}",
        f"Primary bank wallet share: {float(c_row['primary_bank_share_pct']):.1f}%",
    ]
    if fc_30.shortfall_detected:
        cashflow_summary = (
            f"Consented 30d projection indicates a temporary liquidity gap of INR {fc_30.max_gap_inr:,.0f} "
            f"peaking around {fc_30.shortfall_date}, driven by scheduled GST/payroll vs receivables timing."
        )
    else:
        cashflow_summary = (
            f"Consented 30d cash position remains positive (min projected balance INR {fc_30.min_projected_balance_inr:,.0f})."
        )

    if ConsentScope.FX_EXPOSURE_SUMMARY in scopes or ConsentScope.SUMMARY_KPI in scopes:
        fx_angle = (
            f"Net FX exposure totals INR {fx_ov.total_net_exposure_base:,.0f} equivalent; "
            f"offer onshore execution desk & target limit orders during 09:30–16:30 IST."
        )
    else:
        fx_angle = "FX exposure detail not in granted consent scopes."

    talking_points = [
        cashflow_summary,
        fx_angle,
        (
            f"Customer-approved referral active for {approved_refs[0].recommended_facility.value} "
            f"(INR {approved_refs[0].requested_amount_inr:,.0f})."
            if approved_refs
            else "No active credit referral yet; focus on treasury spread optimization & primary share growth."
        ),
    ]

    model_name = "RMBriefEngine"
    if use_llm:
        prompt = (
            f"Client: {c_row['business_name']} ({c_row['industry']})\n"
            f"Health Score: {c_row['health_score']}/100 ({c_row['risk_band']})\n"
            f"Cashflow summary: {cashflow_summary}\n"
            f"FX angle: {fx_angle}\n"
            f"Approved referrals: {len(approved_refs)}\n"
            "Write 3 concise, compliant Bank RM conversation talking points (no credit sanction promises, advisory only). Return 3 plain lines."
        )
        llm_txt, used = generate_grounded_completion(
            system_prompt="You are Bank RM Brief Assistant. Stay concise, factual, and strictly within consented summary metrics.",
            user_prompt=prompt,
            use_llm=True,
            max_tokens=220,
        )
        if llm_txt:
            model_name = used
            parsed_pts = [ln.lstrip("-•*0123456789. ").strip() for ln in llm_txt.splitlines() if ln.strip()]
            if parsed_pts:
                talking_points = parsed_pts[:4]

    # Strictly withhold raw transactions/invoices unless explicitly consented
    raw_txns: Optional[list[TransactionRecord]] = None
    raw_invs: Optional[list[InvoiceRecord]] = None
    if ConsentScope.RAW_TRANSACTIONS in scopes:
        t_rows = conn.execute(
            "SELECT * FROM bank_transactions WHERE client_id = ? ORDER BY txn_date DESC LIMIT 25",
            (client_id,),
        ).fetchall()
        raw_txns = [row_to_transaction(r) for r in t_rows]
    if ConsentScope.RAW_INVOICES in scopes:
        i_rows = conn.execute(
            "SELECT * FROM invoices WHERE client_id = ? ORDER BY issue_date DESC LIMIT 25",
            (client_id,),
        ).fetchall()
        raw_invs = [row_to_invoice(r) for r in i_rows]

    latency_ms = int((time.perf_counter() - t0) * 1000)
    with tx(conn):
        agent_run_id = log_agent_run(
            conn,
            client_id=client_id,
            agent_type=AgentType.RM_BRIEF_GENERATOR,
            model_name=model_name,
            model_version="v1.0",
            consent_id=consent.id,
            input_summary={"scopes": [s.value for s in consent.scopes]},
            output_summary={"talking_points_count": len(talking_points), "raw_txns_exposed": raw_txns is not None},
            confidence_score=0.90,
            explanation="Generated consent-minimized Bank RM conversation brief.",
            latency_ms=latency_ms,
        )
        log_audit(
            conn,
            client_id=client_id,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="RM_BRIEF_VIEW",
            resource_type="rm_client_brief",
            resource_id=client_id,
            consent_id=consent.id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"scopes_used": [s.value for s in consent.scopes], "model": model_name},
        )

    return RmClientBriefResponse(
        client_id=client_id,
        business_name=c_row["business_name"],
        industry=c_row["industry"],
        relationship_tier=RelationshipTier(c_row["relationship_tier"]),
        consent_id=consent.id,
        consent_scopes=consent.scopes,
        health_score=int(c_row["health_score"]),
        risk_band=RiskBand(c_row["risk_band"]),
        primary_bank_share_pct=float(c_row["primary_bank_share_pct"]),
        annual_turnover_inr=float(c_row["annual_turnover_inr"]),
        health_drivers=health_drivers,
        cashflow_pressure_summary=cashflow_summary,
        fx_hedging_angle=fx_angle,
        suggested_talking_points=talking_points,
        approved_referrals=approved_refs,
        raw_transactions=raw_txns,
        raw_invoices=raw_invs,
        agent_run_id=agent_run_id,
        generated_at=utcnow_iso(),
    )


def execute_rm_action(
    conn: sqlite3.Connection,
    client_id: str,
    req: RmActionRequest,
    actor: ActorContext,
) -> RmActionResponse:
    """Update a customer-approved working-capital referral status from the Bank RM workspace."""
    consent = require_active_consent(
        conn,
        client_id=client_id,
        grantee_role="BANK_RM",
        required_scope="WORKING_CAPITAL_SIGNAL",
        actor=actor,
        action="RM_REFERRAL_UPDATE",
        resource_type="working_capital_referral",
    )

    row = conn.execute(
        "SELECT * FROM working_capital_referrals WHERE id = ? AND client_id = ?",
        (req.referral_id, client_id),
    ).fetchone()
    if not row:
        raise ApiError(
            status_code=404,
            code="REFERRAL_NOT_FOUND",
            message=f"Referral '{req.referral_id}' not found for client '{client_id}'.",
            request_id=actor.request_id,
        )

    if row["status"] not in ("SENT_TO_RM", "RM_IN_PROGRESS", "BANK_SANCTIONED"):
        log_audit(
            conn,
            client_id=client_id,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="RM_REFERRAL_UPDATE",
            resource_type="working_capital_referral",
            resource_id=req.referral_id,
            consent_id=consent.id,
            outcome=AuditOutcome.DENIED,
            metadata={"reason": "REFERRAL_NOT_MSME_APPROVED", "current_status": row["status"]},
            durable=True,
        )
        raise ApiError(
            status_code=403,
            code="REFERRAL_NOT_APPROVED",
            message=f"Referral '{req.referral_id}' has not been approved by the MSME owner (status: {row['status']}).",
            request_id=actor.request_id,
        )

    now_iso = utcnow_iso()
    with tx(conn):
        conn.execute(
            """
            UPDATE working_capital_referrals
            SET status = ?, rm_notes = COALESCE(?, rm_notes), assigned_rm_id = ?, updated_at = ?
            WHERE id = ?
            """,
            (req.new_status, req.rm_notes, actor.actor_id, now_iso, req.referral_id),
        )
        audit_id = log_audit(
            conn,
            client_id=client_id,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="RM_REFERRAL_UPDATE",
            resource_type="working_capital_referral",
            resource_id=req.referral_id,
            consent_id=consent.id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"new_status": req.new_status, "rm_notes": req.rm_notes},
        )

    updated = conn.execute("SELECT * FROM working_capital_referrals WHERE id = ?", (req.referral_id,)).fetchone()
    return RmActionResponse(referral=_row_to_referral(updated), audit_log_id=audit_id)
