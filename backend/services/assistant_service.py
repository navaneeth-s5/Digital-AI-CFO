"""Grounded AI CFO Assistant query engine prioritizing local Ollama with deterministic fallback."""

from __future__ import annotations

import sqlite3
import time
from typing import Any

from db import tx
from models import (
    ActorRole,
    AgentType,
    AssistantQueryRequest,
    AssistantQueryResponse,
    AuditOutcome,
    FxIntent,
)
from services.forecast_service import compute_cashflow_forecast
from services.fx_service import get_fx_overview, predict_fx_conversion
from services.governance_service import (
    ActorContext,
    log_agent_run,
    log_audit,
    require_active_consent,
)
from services.insights_service import get_ar_ap_ageing, get_business_insights, get_cockpit_summary
from services.llm_service import generate_grounded_completion


def query_cfo_assistant(
    conn: sqlite3.Connection,
    req: AssistantQueryRequest,
    actor: ActorContext,
) -> AssistantQueryResponse:
    """Answer natural-language CFO / RM questions strictly grounded in SQLite ledger, OCR, & ML state."""
    t0 = time.perf_counter()
    client_id = (req.client_id or actor.client_id).strip()
    consent_id: str | None = None

    is_rm_mode = actor.actor_role == ActorRole.BANK_RM or req.mode.strip().upper() == "RM"
    if actor.actor_role == ActorRole.BANK_RM:
        consent = require_active_consent(
            conn,
            client_id=client_id,
            grantee_role="BANK_RM",
            required_scope="SUMMARY_KPI",
            actor=actor,
            action="ASSISTANT_QUERY_RM",
            resource_type="assistant",
        )
        consent_id = consent.id

    cockpit = get_cockpit_summary(conn, client_id)
    fc_30 = compute_cashflow_forecast(conn, client_id=client_id, horizon_days=30, log_run=False)
    ageing = get_ar_ap_ageing(conn, client_id)
    insights = get_business_insights(conn, client_id, days=90, log_run=False)
    fx_ov = get_fx_overview(conn, client_id)
    fx_usd = predict_fx_conversion(
        conn,
        pair="USDINR",
        amount=25000.0,
        horizon_days=14,
        intent=FxIntent.SELL_FX,
        client_id=None,
    )

    fx_eur = predict_fx_conversion(
        conn,
        pair="EURINR",
        amount=15000.0,
        horizon_days=14,
        intent=FxIntent.SELL_FX,
        client_id=None,
    )
    gbp_rate_info = next((r for r in fx_ov.rates if r.currency == "GBP"), None)

    unrec_row = conn.execute(
        """
        SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_inr), 0.0) AS total_inr
        FROM bank_transactions
        WHERE client_id = ? AND reconciliation_status IN ('UNMATCHED', 'SUGGESTED')
        """,
        (client_id,),
    ).fetchone()
    unrec_cnt = int(unrec_row["cnt"]) if unrec_row else 0
    unrec_inr = round(float(unrec_row["total_inr"]), 2) if unrec_row else 0.0

    inv_cnt_row = conn.execute(
        "SELECT COUNT(*) AS cnt FROM invoices WHERE client_id = ?",
        (client_id,),
    ).fetchone()
    inv_cnt = int(inv_cnt_row["cnt"]) if inv_cnt_row else 0

    data_points: dict[str, Any] = {
        "client_id": client_id,
        "business_name": cockpit.business_name,
        "total_cash_balance_inr": cockpit.total_cash_balance_inr,
        "available_od_headroom_inr": cockpit.available_od_headroom_inr,
        "forecast_30d_shortfall": fc_30.shortfall_detected,
        "forecast_30d_gap_inr": fc_30.max_gap_inr,
        "forecast_30d_shortfall_date": fc_30.shortfall_date,
        "open_receivables_inr": ageing.receivables_buckets.total,
        "open_payables_inr": ageing.payables_buckets.total,
        "unreconciled_txns_count": unrec_cnt,
        "unreconciled_txns_inr": unrec_inr,
        "invoices_count": inv_cnt,
        "operating_margin_90d_pct": insights.operating_margin_pct,
        "anomalies_count": len(insights.anomalies),
        "fx_holdings_total_inr": fx_ov.total_held_value_base,
        "usdinr_spot": fx_usd.spot_rate,
        "usdinr_best_date": fx_usd.best_day_recommendation.best_date,
        "usdinr_action": fx_usd.best_day_recommendation.action.value,
    }

    citations: list[dict[str, Any]] = [
        {"type": "cockpit", "id": client_id, "label": f"Cash Balance: INR {cockpit.total_cash_balance_inr:,.0f}", "route": "/"},
        {"type": "forecast", "id": f"{client_id}_30d", "label": f"30d Forecast ({'Gap ' + str(int(fc_30.max_gap_inr)) if fc_30.shortfall_detected else 'Surplus'})", "route": "/cash-flow"},
        {"type": "fx", "id": "USDINR", "label": f"USDINR Spot {fx_usd.spot_rate:.4f} ({fx_usd.best_day_recommendation.action.value})", "route": "/fx-studio"},
    ]
    if ageing.priority_queue:
        top_inv = ageing.priority_queue[0]
        citations.append(
            {"type": "invoice", "id": top_inv.invoice_id, "label": f"Inv {top_inv.invoice_number} ({top_inv.currency.value} {top_inv.outstanding_amount:,.2f})", "route": "/invoices"}
        )
    if insights.anomalies:
        top_anom = insights.anomalies[0]
        citations.append(
            {"type": "anomaly", "id": top_anom.id, "label": f"Anomaly {top_anom.txn_date} (Z={top_anom.z_score})", "route": "/cash-flow"}
        )

    # Build grounded prompt for local Ollama
    top_ar_desc = (
        f"{ageing.priority_queue[0].invoice_number} ({ageing.priority_queue[0].counterparty_name}, "
        f"INR {ageing.priority_queue[0].outstanding_inr:,.0f}, {ageing.priority_queue[0].days_overdue}d overdue)"
        if ageing.priority_queue
        else "None"
    )
    top_anom_desc = (
        f"{insights.anomalies[0].description} on {insights.anomalies[0].txn_date} (INR {insights.anomalies[0].amount_inr:,.0f}, Z={insights.anomalies[0].z_score})"
        if insights.anomalies
        else "None"
    )

    context_block = (
        f"Business: {cockpit.business_name} ({'Bank RM Consented View' if is_rm_mode else 'MSME CFO View'})\n"
        f"- Total Cash Balance: INR {cockpit.total_cash_balance_inr:,.2f} (OD Headroom: INR {cockpit.available_od_headroom_inr:,.2f})\n"
        f"- 30-Day Cash Flow: Inflows INR {cockpit.period_30d.inflows_inr:,.2f}, Outflows INR {cockpit.period_30d.outflows_inr:,.2f}\n"
        f"- 30-Day Forecast: Shortfall={fc_30.shortfall_detected}, Gap=INR {fc_30.max_gap_inr:,.2f}, Shortfall Date={fc_30.shortfall_date}, Min Balance=INR {fc_30.min_projected_balance_inr:,.2f}\n"
        f"- Open Receivables: INR {ageing.receivables_buckets.total:,.2f} | Open Payables: INR {ageing.payables_buckets.total:,.2f}\n"
        f"- Top Priority Invoice: {top_ar_desc}\n"
        f"- Unreconciled Bank Entries: {unrec_cnt} entries totaling INR {unrec_inr:,.2f}\n"
        f"- 90d Operating Margin: {insights.operating_margin_pct:.2f}% | Spend Anomalies ({len(insights.anomalies)}): Top = {top_anom_desc}\n"
        f"- FX Treasury Holdings: INR {fx_ov.total_held_value_base:,.2f} | "
        f"USD/INR Spot={fx_usd.spot_rate:.4f} (USD 25,000 today = INR {fx_usd.today_converted_amount:,.2f}, "
        f"T+1 {fx_usd.next_day_prediction.date}={fx_usd.next_day_prediction.predicted_rate:.4f} [{fx_usd.next_day_prediction.direction.value}], "
        f"Best Day={fx_usd.best_day_recommendation.best_date} at {fx_usd.best_day_recommendation.predicted_rate:.4f} -> "
        f"expected gain +INR {fx_usd.best_day_recommendation.expected_gain_amount:,.2f}, Action={fx_usd.best_day_recommendation.action.value}); "
        f"EUR/INR Spot={fx_eur.spot_rate:.4f} (EUR 15,000 today = INR {fx_eur.today_converted_amount:,.2f}, "
        f"Best Day={fx_eur.best_day_recommendation.best_date}, Action={fx_eur.best_day_recommendation.action.value}); "
        f"GBP/INR Spot={(gbp_rate_info.spot_rate if gbp_rate_info else 0.0):.4f}; "
        f"Peak Session={fx_usd.session_advisory.recommended_window_label} (saves ~{fx_usd.session_advisory.estimated_spread_savings_bps:.1f} bps vs off-hours)\n"
    )

    system_prompt = (
        "You are SME Digital CFO Assistant. Answer the user's question concisely in 3-5 bullet points "
        "using ONLY the exact verified numbers copied directly from the Context below (do NOT recalculate or round figures differently). Never invent numbers or promise loan sanction."
    )
    user_prompt = f"Context:\n{context_block}\nQuestion: {req.question}"

    llm_answer, model_used = generate_grounded_completion(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        use_llm=req.use_llm,
        max_tokens=360,
    )

    if llm_answer:
        answer = llm_answer
    else:
        # Deterministic grounded synthesis when Ollama is offline or disabled in tests
        q_low = req.question.lower()
        bullets: list[str] = []
        if any(k in q_low for k in ("gap", "shortfall", "cash", "forecast", "runway", "liquidity")):
            if fc_30.shortfall_detected:
                bullets.append(
                    f"**30-Day Liquidity Gap**: Projected shortfall of **INR {fc_30.max_gap_inr:,.2f}** around **{fc_30.shortfall_date}** against current cash of **INR {cockpit.total_cash_balance_inr:,.2f}**."
                )
            else:
                bullets.append(
                    f"**30-Day Cash Position**: Projected minimum balance remains positive at **INR {fc_30.min_projected_balance_inr:,.2f}** (current cash **INR {cockpit.total_cash_balance_inr:,.2f}**)."
                )
            bullets.append(
                f"**Receivables Lever**: Accelerating open AR (**INR {ageing.receivables_buckets.total:,.2f}**, led by {top_ar_desc}) directly bridges near-term working-capital pressure."
            )
        if any(k in q_low for k in ("fx", "usd", "eur", "gbp", "currency", "convert", "rate")):
            bullets.append(
                f"**FX Conversion Timing (USD/INR)**: Current spot is **{fx_usd.spot_rate:.4f}**. Ridge ML recommends **{fx_usd.best_day_recommendation.action.value}** targeting **{fx_usd.best_day_recommendation.best_date}** ({fx_usd.best_day_recommendation.predicted_rate:.4f})."
            )
            bullets.append(
                f"**Execution Window**: Execute during **{fx_usd.session_advisory.recommended_window_label}** to save ~**{fx_usd.session_advisory.estimated_spread_savings_bps:.1f} bps** vs off-hours spreads."
            )
        if any(k in q_low for k in ("reconcil", "invoice", "unmatched", "anomal", "spend", "expense", "margin")):
            bullets.append(
                f"**Reconciliation & Invoices**: **{unrec_cnt}** bank entries (**INR {unrec_inr:,.2f}**) await matching across **{inv_cnt}** stored invoices."
            )
            bullets.append(
                f"**Margin & Spend Anomalies**: 90d operating margin is **{insights.operating_margin_pct:.1f}%** with **{len(insights.anomalies)}** flagged anomaly(ies) (top: {top_anom_desc})."
            )
        if not bullets:
            bullets = [
                f"**Cash & Headroom**: Total liquid cash is **INR {cockpit.total_cash_balance_inr:,.2f}** with **INR {cockpit.available_od_headroom_inr:,.2f}** OD headroom.",
                f"**30d Outlook**: {'Shortfall of INR ' + format(fc_30.max_gap_inr, ',.2f') + ' projected on ' + str(fc_30.shortfall_date) if fc_30.shortfall_detected else 'No 30-day shortfall projected'}.",
                f"**AR / AP & FX**: Open AR **INR {ageing.receivables_buckets.total:,.2f}** vs AP **INR {ageing.payables_buckets.total:,.2f}**; FX treasury **INR {fx_ov.total_held_value_base:,.2f}** (USDINR {fx_usd.spot_rate:.4f}).",
                f"**Operations**: **{unrec_cnt}** unreconciled ledger items and **{len(insights.anomalies)}** spend anomalies require review.",
            ]
        answer = "\n".join(f"- {b}" for b in bullets)

    conf_note = (
        f"Grounded in {cockpit.period_30d.transaction_count} recent transactions & {inv_cnt} invoices "
        f"| Model: {model_used} | Advisory only"
    )
    latency_ms = int((time.perf_counter() - t0) * 1000)

    with tx(conn):
        agent_run_id = log_agent_run(
            conn,
            client_id=client_id,
            agent_type=AgentType.BUSINESS_INSIGHTS,
            model_name=model_used,
            model_version="v1.0",
            consent_id=consent_id,
            input_summary={"question": req.question[:200], "mode": req.mode},
            output_summary={"citations_count": len(citations), "model_used": model_used},
            confidence_score=0.91,
            explanation=f"Answered CFO assistant query via {model_used}.",
            latency_ms=latency_ms,
        )
        log_audit(
            conn,
            client_id=client_id,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="ASSISTANT_QUERY",
            resource_type="assistant",
            resource_id=client_id,
            consent_id=consent_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"model_used": model_used, "mode": req.mode},
        )

    return AssistantQueryResponse(
        answer=answer,
        citations=citations,
        data_points_used=data_points,
        confidence_note=conf_note,
        model_used=model_used,
        agent_run_id=agent_run_id,
    )
