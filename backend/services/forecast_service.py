"""30-day & 180-day Cash-Flow Forecasting Engine with confidence bands and what-if levers."""

from __future__ import annotations

import math
import sqlite3
import time
from collections import defaultdict
from datetime import date, timedelta
from typing import Optional

import numpy as np

from db import tx
from models import (
    AgentType,
    CashflowForecastResponse,
    ForecastPoint,
    WhatIfLever,
)
from services.fx_service import get_rate_to_inr
from services.governance_service import log_agent_run, utcnow_iso


def compute_cashflow_forecast(
    conn: sqlite3.Connection,
    *,
    client_id: str,
    horizon_days: int = 30,
    scenario: str = "BASE",
    log_run: bool = True,
) -> CashflowForecastResponse:
    """Project daily cash balances over 30 or 180 days with 90% confidence bands & levers."""
    t0 = time.perf_counter()
    horizon = max(1, min(int(horizon_days), 180))
    scen = scenario.strip().upper()
    today = date.today()

    # 1. Starting liquid balance & OD headroom across accounts converted to INR
    acct_rows = conn.execute(
        """
        SELECT id, account_type, currency, current_balance, od_limit
        FROM accounts
        WHERE client_id = ?
        """,
        (client_id,),
    ).fetchall()
    starting_balance_inr = 0.0
    od_headroom_inr = 0.0
    for a in acct_rows:
        fx_rate = get_rate_to_inr(conn, a["currency"])
        starting_balance_inr += float(a["current_balance"]) * fx_rate
        od_headroom_inr += float(a["od_limit"] or 0.0) * fx_rate
    starting_balance_inr = round(starting_balance_inr, 2)
    od_headroom_inr = round(od_headroom_inr, 2)

    # 2. Scheduled AR & AP from open invoices
    inv_rows = conn.execute(
        """
        SELECT id, doc_type, direction, currency, gross_amount, signed_amount, paid_amount,
               fx_rate_to_inr, issue_date, due_date, status
        FROM invoices
        WHERE client_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')
        """,
        (client_id,),
    ).fetchall()

    ar_slip_days = 5
    ar_collection_mult = 1.0
    if scen == "STRESS":
        ar_slip_days = 15
        ar_collection_mult = 0.80
    elif scen == "OPTIMISTIC":
        ar_slip_days = 0
        ar_collection_mult = 1.15

    daily_inflows: dict[date, float] = defaultdict(float)
    daily_outflows: dict[date, float] = defaultdict(float)
    open_ar_total = 0.0
    open_ap_total = 0.0
    overdue_ar_total = 0.0
    deferrable_ap_total = 0.0

    for idx_inv, inv in enumerate(inv_rows):
        fx_rate = get_rate_to_inr(conn, inv["currency"]) or float(inv["fx_rate_to_inr"] or 1.0)
        if inv["doc_type"] == "CREDIT_NOTE":
            rem_signed = (float(inv["signed_amount"]) + float(inv["paid_amount"])) * fx_rate
            rem_abs = abs(rem_signed)
        else:
            rem_abs = max(0.0, float(inv["gross_amount"]) - float(inv["paid_amount"])) * fx_rate

        if rem_abs <= 0:
            continue

        try:
            due_dt = date.fromisoformat(inv["due_date"]) if inv["due_date"] else (date.fromisoformat(inv["issue_date"]) + timedelta(days=30))
        except ValueError:
            due_dt = today + timedelta(days=14)

        days_overdue = (today - due_dt).days
        if inv["direction"] == "RECEIVABLE":
            if inv["doc_type"] == "CREDIT_NOTE":
                open_ar_total -= rem_abs
                sched_dt = max(today + timedelta(days=2), due_dt)
                daily_inflows[sched_dt] -= rem_abs
                continue
            open_ar_total += rem_abs
            if days_overdue > 0:
                overdue_ar_total += rem_abs
            weight = 0.85 if days_overdue > 60 else (0.90 if days_overdue > 30 else 0.95)
            # Spread overdue collections realistically across days 4..18 if already past due
            if due_dt <= today:
                sched_dt = today + timedelta(days=4 + (idx_inv % 7) + max(0, ar_slip_days - 5))
            else:
                sched_dt = max(today + timedelta(days=2), due_dt + timedelta(days=ar_slip_days))
            daily_inflows[sched_dt] += rem_abs * weight * ar_collection_mult
        else:
            if inv["doc_type"] == "CREDIT_NOTE":
                open_ap_total -= rem_abs
                sched_dt = max(today + timedelta(days=2), due_dt)
                daily_outflows[sched_dt] -= rem_abs
                continue
            open_ap_total += rem_abs
            if days_overdue <= 0:
                deferrable_ap_total += rem_abs * 0.4
            sched_dt = max(today + timedelta(days=2 + (idx_inv % 3)), due_dt)
            daily_outflows[sched_dt] += rem_abs

    # 3. Recurring obligations & residual daily baseline from trailing 90d bank_transactions
    cutoff_90 = (today - timedelta(days=90)).isoformat()
    txn_rows = conn.execute(
        """
        SELECT txn_date, direction, amount_inr, category, reconciliation_status
        FROM bank_transactions
        WHERE client_id = ? AND txn_date >= ?
        ORDER BY txn_date ASC
        """,
        (client_id, cutoff_90),
    ).fetchall()

    cat_amounts: dict[str, list[float]] = defaultdict(list)
    non_rec_daily_in: dict[str, float] = defaultdict(float)
    non_rec_daily_out: dict[str, float] = defaultdict(float)

    recurring_cats = {"PAYROLL", "TAX_GST", "RENT_UTILITIES", "LOAN_EMI"}
    for t in txn_rows:
        amt = float(t["amount_inr"])
        cat = t["category"]
        if t["direction"] == "debit" and cat in recurring_cats:
            cat_amounts[cat].append(amt)
        elif t["reconciliation_status"] != "MATCHED":
            if t["direction"] == "credit":
                non_rec_daily_in[t["txn_date"]] += amt
            else:
                non_rec_daily_out[t["txn_date"]] += amt

    payroll_med = float(np.median(cat_amounts["PAYROLL"])) if cat_amounts["PAYROLL"] else 0.0
    gst_med = float(np.median(cat_amounts["TAX_GST"])) if cat_amounts["TAX_GST"] else 0.0
    rent_med = float(np.median(cat_amounts["RENT_UTILITIES"])) if cat_amounts["RENT_UTILITIES"] else 0.0
    emi_med = float(np.median(cat_amounts["LOAN_EMI"])) if cat_amounts["LOAN_EMI"] else 0.0

    # Residual daily inflow & outflow baselines (median over active days scaled to calendar rate)
    in_vals = list(non_rec_daily_in.values())
    out_vals = list(non_rec_daily_out.values())
    base_weekday_in = float(np.median(in_vals)) * 0.45 * ar_collection_mult if in_vals else 0.0
    base_weekday_out = float(np.median(out_vals)) * 0.55 if out_vals else 0.0

    all_dates_seen = sorted(set(non_rec_daily_in.keys()) | set(non_rec_daily_out.keys()))
    net_series = [non_rec_daily_in.get(d, 0.0) - non_rec_daily_out.get(d, 0.0) for d in all_dates_seen]
    if len(net_series) >= 5:
        med_net = float(np.median(net_series))
        mad = float(np.median([abs(v - med_net) for v in net_series]))
        residual_std = max(mad * 1.4826 * 0.55, 22000.0)
    elif len(net_series) >= 1:
        residual_std = 0.15 * max(float(np.mean(np.abs(net_series))), 1000.0)
    else:
        residual_std = 0.0

    # 4. Simulate daily trajectory over horizon_days
    points: list[ForecastPoint] = []
    balance = starting_balance_inr
    min_balance = starting_balance_inr
    shortfall_date: Optional[str] = None

    for day_idx in range(1, horizon + 1):
        cur_dt = today + timedelta(days=day_idx)
        is_weekday = cur_dt.weekday() < 5

        inflow = max(0.0, daily_inflows.get(cur_dt, 0.0))
        outflow = max(0.0, daily_outflows.get(cur_dt, 0.0))

        # Baseline operating flows on weekdays
        if is_weekday:
            inflow += base_weekday_in
            outflow += base_weekday_out

        # Recurring monthly commitments
        if cur_dt.day == 1:
            outflow += payroll_med
        if cur_dt.day == 5:
            outflow += rent_med
        if cur_dt.day == 10:
            outflow += emi_med
        if cur_dt.day == 20:
            outflow += gst_med

        inflow = round(inflow, 2)
        outflow = round(outflow, 2)
        balance = round(balance + inflow - outflow, 2)

        half_band = round(1.645 * residual_std * math.sqrt(day_idx), 2)
        lower_band = round(balance - half_band, 2)
        upper_band = round(balance + half_band, 2)
        is_shortfall = (balance + od_headroom_inr) < 0.0

        if balance < min_balance:
            min_balance = balance
        if is_shortfall and shortfall_date is None:
            shortfall_date = cur_dt.isoformat()

        points.append(
            ForecastPoint(
                date=cur_dt.isoformat(),
                projected_inflow_inr=inflow,
                projected_outflow_inr=outflow,
                projected_balance_inr=balance,
                lower_band_inr=lower_band,
                upper_band_inr=upper_band,
                shortfall_flag=is_shortfall,
            )
        )

    shortfall_detected = (min_balance + od_headroom_inr) < 0.0
    max_gap_inr = round(max(0.0, -(min_balance + od_headroom_inr)), 2)

    is_empty_history = len(acct_rows) == 0 and len(inv_rows) == 0 and len(txn_rows) == 0
    if is_empty_history:
        confidence_pct = 0.0
        assumptions = [
            "No financial history recorded yet. Add a bank account, import statements, or upload invoices to project future cash flow."
        ]
    else:
        confidence_pct = round(max(62.0, min(91.0, 86.0 - 0.08 * horizon)), 1)
        assumptions = [
            f"Open receivables (INR {open_ar_total:,.0f}) weighted 85–95% with +{ar_slip_days}d collection timing.",
            f"Recurring obligations modeled: Payroll (INR {payroll_med:,.0f} on 1st), Rent (INR {rent_med:,.0f} on 5th), EMI (INR {emi_med:,.0f} on 10th), and GST (INR {gst_med:,.0f} on 20th).",
            "Non-recurring operating cash flows derived from 90-day weekday median with +/- 1.645 sigma confidence bands.",
        ]

    accel_impact = round(overdue_ar_total, 2)
    defer_impact = round(deferrable_ap_total, 2)
    levers: list[WhatIfLever] = []
    if accel_impact > 0:
        levers.append(
            WhatIfLever(
                lever_id="collect_overdue_ar",
                label=f"Accelerate overdue receivables (+INR {accel_impact:,.0f} within 10 days)",
                impact_on_min_balance_inr=accel_impact,
                eliminates_shortfall=(min_balance + accel_impact) >= 0.0,
            )
        )
    if defer_impact > 0:
        levers.append(
            WhatIfLever(
                lever_id="defer_non_critical_ap",
                label=f"Negotiate +15d supplier credit on non-urgent payables (+INR {defer_impact:,.0f})",
                impact_on_min_balance_inr=defer_impact,
                eliminates_shortfall=(min_balance + defer_impact) >= 0.0,
            )
        )

    if log_run and client_id:
        latency_ms = int((time.perf_counter() - t0) * 1000)
        with tx(conn):
            log_agent_run(
                conn,
                client_id=client_id,
                agent_type=AgentType.CASHFLOW_FORECAST,
                model_name="HybridCashflowEngine",
                model_version="v1.0",
                input_summary={
                    "horizon_days": horizon,
                    "scenario": scen,
                    "starting_balance_inr": starting_balance_inr,
                    "open_invoices_count": len(inv_rows),
                    "history_txns_count": len(txn_rows),
                },
                output_summary={
                    "min_projected_balance_inr": round(min_balance, 2),
                    "shortfall_detected": shortfall_detected,
                    "shortfall_date": shortfall_date,
                    "max_gap_inr": max_gap_inr,
                },
                confidence_score=round(confidence_pct / 100.0, 3),
                explanation=(
                    f"{horizon}-day {scen} forecast: min balance INR {min_balance:,.0f}"
                    + (f" (shortfall INR {max_gap_inr:,.0f} on {shortfall_date})." if shortfall_detected else " (no shortfall).")
                ),
                latency_ms=latency_ms,
            )

    return CashflowForecastResponse(
        client_id=client_id,
        horizon_days=horizon,
        generated_at=utcnow_iso(),
        current_balance_inr=starting_balance_inr,
        od_headroom_inr=od_headroom_inr,
        min_projected_balance_inr=round(min_balance, 2),
        shortfall_detected=shortfall_detected,
        shortfall_date=shortfall_date,
        max_gap_inr=max_gap_inr,
        confidence_pct=confidence_pct,
        points=points,
        assumptions=assumptions,
        what_if_levers=levers,
    )
