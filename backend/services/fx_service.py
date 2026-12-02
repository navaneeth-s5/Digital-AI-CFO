"""FX intelligence, Frankfurter ECB client, SQLite cache, Ridge ML predictor, and session advisor."""

from __future__ import annotations

import math
import sqlite3
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

import httpx
import numpy as np
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from config import (
    FALLBACK_FX_RATES_TO_INR,
    FOREIGN_CURRENCIES,
    FRANKFURTER_BASE_URL,
    FRANKFURTER_TIMEOUT_SECONDS,
    FX_CACHE_MIN_POINTS,
    FX_CACHE_TTL_HOURS,
    FX_HISTORY_LOOKBACK_DAYS,
    SUPPORTED_CURRENCIES,
)
from db import tx
from models import (
    AgentType,
    AuditOutcome,
    FxActionRecommendation,
    FxBestDayRecommendation,
    FxDataSource,
    FxDirection,
    FxFeatureExplanation,
    FxHistoricalPoint,
    FxHoldingItem,
    FxHoldingsUpsertRequest,
    FxIntent,
    FxModelMetadata,
    FxNextDayPrediction,
    FxOverviewResponse,
    FxPredictionResponse,
    FxRateOverviewItem,
    FxRefreshResponse,
    FxSessionAdvisory,
    FxSessionWindow,
    FxTrajectoryPoint,
    HoldingType,
    LiquidityGrade,
    SupportedCurrency,
)
from services.governance_service import ActorContext, ApiError, log_agent_run, log_audit, new_id, utcnow_iso

IST_TZ = timezone(timedelta(hours=5, minutes=30))

FEATURE_META: list[tuple[str, str]] = [
    ("ret_lag_1d", "1-day return momentum"),
    ("ret_lag_2d", "2-day lagged return impulse"),
    ("ret_lag_3d", "3-day lagged mean-reversion signal"),
    ("ret_lag_4d", "4-day lagged trend persistence"),
    ("ret_lag_6d", "Weekly return echo"),
    ("ema_5_spread", "Spot spread vs 5-day EMA"),
    ("ema_14_spread", "Spot spread vs 14-day EMA"),
    ("ema_30_spread", "Spot spread vs 30-day EMA"),
    ("ema_5_14_cross", "5-day vs 14-day EMA trend crossover"),
    ("rsi_14_centered", "14-day RSI overbought/oversold oscillator"),
    ("volatility_14d", "14-day realized return volatility"),
    ("weekday_sin", "Intra-week seasonality (sin)"),
    ("weekday_cos", "Intra-week seasonality (cos)"),
]


def _parse_iso_dt(ts: str) -> datetime:
    cleaned = ts.rstrip("Z")
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _generate_synthetic_series(currency: str, end_date: date, days: int = FX_HISTORY_LOOKBACK_DAYS) -> list[tuple[str, float]]:
    """Generate a deterministic Ornstein-Uhlenbeck mean-reverting FX series anchored to benchmark."""
    anchor = FALLBACK_FX_RATES_TO_INR[currency]
    seed = sum(ord(ch) for ch in currency) * 1337 + 42
    rng = np.random.default_rng(seed)

    dates: list[date] = []
    cur = end_date - timedelta(days=days)
    while cur <= end_date:
        if cur.weekday() < 5:
            dates.append(cur)
        cur += timedelta(days=1)

    n = len(dates)
    theta = 0.08
    sigma = 0.0028 if currency in ("USD", "HKD", "SGD") else 0.0038
    mu = math.log(anchor)
    # Start slightly offset so trajectory has realistic drift and mean-reversion
    x = mu + rng.normal(0.0, 0.012)
    log_vals = [x]
    for i in range(1, n):
        seasonal = 0.0005 * math.sin(2.0 * math.pi * i / 14.0)
        dx = theta * (mu - log_vals[-1]) + sigma * float(rng.normal()) + seasonal
        log_vals.append(log_vals[-1] + dx)

    # Shift smoothly so last point lands within ~0.3% of benchmark spot
    shift = (mu - log_vals[-1]) * 0.85
    series: list[tuple[str, float]] = []
    for d, lv in zip(dates, log_vals):
        rate = round(math.exp(lv + shift), 6)
        series.append((d.isoformat(), rate))
    return series


def _upsert_inr_rates(
    conn: sqlite3.Connection,
    rows: list[tuple[str, str, float, str, str]],
) -> None:
    """Upsert (rate_date, base_currency, rate_to_inr, source, fetched_at) into fx_rates_cache."""
    if not rows:
        return
    with tx(conn):
        conn.executemany(
            """
            INSERT INTO fx_rates_cache (rate_date, base_currency, quote_currency, rate, source, fetched_at)
            VALUES (?, ?, 'INR', ?, ?, ?)
            ON CONFLICT(rate_date, base_currency, quote_currency) DO UPDATE SET
                rate = excluded.rate,
                source = excluded.source,
                fetched_at = excluded.fetched_at
            """,
            rows,
        )


def _load_inr_series(
    conn: sqlite3.Connection,
    currency: str,
    lookback_days: int = FX_HISTORY_LOOKBACK_DAYS,
) -> tuple[list[tuple[str, float]], str, Optional[str]]:
    """Load cached currency->INR series over trailing lookback_days."""
    cutoff = (date.today() - timedelta(days=lookback_days + 7)).isoformat()
    rows = conn.execute(
        """
        SELECT rate_date, rate, source, fetched_at
        FROM fx_rates_cache
        WHERE base_currency = ? AND quote_currency = 'INR' AND rate_date >= ?
        ORDER BY rate_date ASC
        """,
        (currency, cutoff),
    ).fetchall()
    if not rows:
        return [], FxDataSource.FALLBACK_SYNTHETIC.value, None
    series = [(r["rate_date"], float(r["rate"])) for r in rows]
    latest_source = rows[-1]["source"]
    latest_fetched = max(r["fetched_at"] for r in rows)
    return series, latest_source, latest_fetched


def _is_cache_fresh(
    conn: sqlite3.Connection,
    currencies: tuple[str, ...] = FOREIGN_CURRENCIES,
) -> bool:
    """Return True if cache has >= FX_CACHE_MIN_POINTS recent points and fetched_at < 4h old."""
    cutoff = (date.today() - timedelta(days=FX_HISTORY_LOOKBACK_DAYS + 7)).isoformat()
    min_fetched = (datetime.now(timezone.utc) - timedelta(hours=FX_CACHE_TTL_HOURS)).strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )
    for ccy in currencies:
        row = conn.execute(
            """
            SELECT COUNT(*) AS cnt, MAX(fetched_at) AS max_fetched
            FROM fx_rates_cache
            WHERE base_currency = ? AND quote_currency = 'INR' AND rate_date >= ?
            """,
            (ccy, cutoff),
        ).fetchone()
        if not row or int(row["cnt"]) < FX_CACHE_MIN_POINTS:
            return False
        if not row["max_fetched"] or row["max_fetched"] < min_fetched:
            return False
    return True


def _fetch_frankfurter_rates(start_date: date, end_date: date) -> list[tuple[str, str, float, str, str]]:
    """Fetch 90-day range + latest quotes from api.frankfurter.dev using httpx.get."""
    symbols = ",".join(FOREIGN_CURRENCIES)
    range_url = f"{FRANKFURTER_BASE_URL}/{start_date.isoformat()}..{end_date.isoformat()}"
    latest_url = f"{FRANKFURTER_BASE_URL}/latest"
    params = {"base": "INR", "symbols": symbols}

    range_resp = httpx.get(range_url, params=params, timeout=FRANKFURTER_TIMEOUT_SECONDS)
    range_resp.raise_for_status()
    range_json = range_resp.json()

    latest_json: dict[str, Any] = {}
    try:
        latest_resp = httpx.get(latest_url, params=params, timeout=FRANKFURTER_TIMEOUT_SECONDS)
        latest_resp.raise_for_status()
        latest_json = latest_resp.json()
    except Exception:
        latest_json = {}

    now_iso = utcnow_iso()
    records: dict[tuple[str, str], tuple[str, str, float, str, str]] = {}

    rates_by_date = range_json.get("rates") or {}
    if isinstance(rates_by_date, dict):
        for dt_str, ccy_map in rates_by_date.items():
            if not isinstance(ccy_map, dict):
                continue
            for ccy, inv_rate in ccy_map.items():
                if ccy in FOREIGN_CURRENCIES and isinstance(inv_rate, (int, float)) and inv_rate > 0:
                    rate_to_inr = round(1.0 / float(inv_rate), 6)
                    records[(dt_str, ccy)] = (
                        dt_str,
                        ccy,
                        rate_to_inr,
                        FxDataSource.FRANKFURTER_ECB.value,
                        now_iso,
                    )

    latest_date = latest_json.get("date")
    latest_rates = latest_json.get("rates")
    if isinstance(latest_date, str) and isinstance(latest_rates, dict):
        for ccy, inv_rate in latest_rates.items():
            if ccy in FOREIGN_CURRENCIES and isinstance(inv_rate, (int, float)) and inv_rate > 0:
                rate_to_inr = round(1.0 / float(inv_rate), 6)
                records[(latest_date, ccy)] = (
                    latest_date,
                    ccy,
                    rate_to_inr,
                    FxDataSource.FRANKFURTER_ECB.value,
                    now_iso,
                )

    if not records:
        raise ValueError("Frankfurter API returned empty FX rate payload")

    return list(records.values())


def ensure_fx_rates_cached(
    conn: sqlite3.Connection,
    *,
    force_refresh: bool = False,
) -> tuple[FxDataSource, int, int, str]:
    """Ensure SQLite fx_rates_cache has 90d data; sync from Frankfurter or fallback synthetically.

    Returns (data_source, synced_dates_count, synced_rows_count, latest_date).
    """
    if not force_refresh and _is_cache_fresh(conn):
        series, src, _ = _load_inr_series(conn, "USD")
        latest_dt = series[-1][0] if series else date.today().isoformat()
        try:
            ds = FxDataSource(src)
        except ValueError:
            ds = FxDataSource.FRANKFURTER_ECB
        return ds, len(series), 0, latest_dt

    end_dt = date.today()
    start_dt = end_dt - timedelta(days=FX_HISTORY_LOOKBACK_DAYS)
    try:
        rows = _fetch_frankfurter_rates(start_dt, end_dt)
        # Ensure minimum history length if upstream returned sparse window
        dates_present = {r[0] for r in rows}
        if len(dates_present) < 40:
            raise ValueError(f"Insufficient Frankfurter dates ({len(dates_present)})")
        _upsert_inr_rates(conn, rows)
        latest_dt = max(r[0] for r in rows)
        return FxDataSource.FRANKFURTER_ECB, len(dates_present), len(rows), latest_dt
    except Exception:
        # Check if stale cache already has >= 55 points; if force_refresh or cold cache, write synthetic
        existing_series, existing_src, _ = _load_inr_series(conn, "USD")
        if not force_refresh and len(existing_series) >= FX_CACHE_MIN_POINTS:
            try:
                ds = FxDataSource(existing_src)
            except ValueError:
                ds = FxDataSource.FALLBACK_SYNTHETIC
            return ds, len(existing_series), 0, existing_series[-1][0]

        now_iso = utcnow_iso()
        synth_rows: list[tuple[str, str, float, str, str]] = []
        for ccy in FOREIGN_CURRENCIES:
            for dt_str, rate in _generate_synthetic_series(ccy, end_dt):
                synth_rows.append((dt_str, ccy, rate, FxDataSource.FALLBACK_SYNTHETIC.value, now_iso))
        _upsert_inr_rates(conn, synth_rows)
        dates_count = len({r[0] for r in synth_rows})
        latest_dt = max(r[0] for r in synth_rows)
        return FxDataSource.FALLBACK_SYNTHETIC, dates_count, len(synth_rows), latest_dt


def get_spot_rate(
    conn: sqlite3.Connection,
    source_currency: str,
    target_currency: str = "INR",
) -> tuple[float, str, FxDataSource]:
    """Return latest spot rate for source_currency -> target_currency."""
    src = source_currency.upper()
    tgt = target_currency.upper()
    if src == tgt:
        return 1.0, date.today().isoformat(), FxDataSource.FRANKFURTER_ECB

    ds, _, _, _ = ensure_fx_rates_cached(conn)
    if tgt == "INR":
        series, raw_src, _ = _load_inr_series(conn, src)
        if series:
            try:
                src_enum = FxDataSource(raw_src)
            except ValueError:
                src_enum = ds
            return series[-1][1], series[-1][0], src_enum
        return FALLBACK_FX_RATES_TO_INR.get(src, 1.0), date.today().isoformat(), FxDataSource.FALLBACK_SYNTHETIC

    if src == "INR":
        tgt_rate, dt_str, tgt_ds = get_spot_rate(conn, tgt, "INR")
        return round(1.0 / tgt_rate, 6), dt_str, tgt_ds

    r_src, dt_src, ds_src = get_spot_rate(conn, src, "INR")
    r_tgt, _, ds_tgt = get_spot_rate(conn, tgt, "INR")
    cross_ds = (
        FxDataSource.FALLBACK_SYNTHETIC
        if FxDataSource.FALLBACK_SYNTHETIC in (ds_src, ds_tgt)
        else FxDataSource.DERIVED_CROSS
    )
    return round(r_src / r_tgt, 6), dt_src, cross_ds


def get_rate_to_inr(conn: sqlite3.Connection, currency: str) -> float:
    """Convenience helper returning scalar spot rate from currency to INR."""
    ccy = (currency or "INR").upper()
    if ccy == "INR":
        return 1.0
    if ccy not in SUPPORTED_CURRENCIES:
        return 1.0
    rate, _, _ = get_spot_rate(conn, ccy, "INR")
    return rate


def get_pair_series(
    conn: sqlite3.Connection,
    source_currency: str,
    target_currency: str,
) -> tuple[list[tuple[str, float]], FxDataSource]:
    """Return aligned historical daily (date, rate) series for source -> target."""
    src = source_currency.upper()
    tgt = target_currency.upper()
    if src not in SUPPORTED_CURRENCIES or tgt not in SUPPORTED_CURRENCIES or src == tgt:
        raise ApiError(
            status_code=400,
            code="INVALID_FX_PAIR",
            message=f"Unsupported FX pair '{src}{tgt}'.",
            details={"supported_currencies": list(SUPPORTED_CURRENCIES)},
        )

    ds, _, _, _ = ensure_fx_rates_cached(conn)
    if tgt == "INR":
        series, raw_src, _ = _load_inr_series(conn, src)
        try:
            src_enum = FxDataSource(raw_src)
        except ValueError:
            src_enum = ds
        return series, src_enum

    if src == "INR":
        tgt_series, raw_src, _ = _load_inr_series(conn, tgt)
        inv = [(d, round(1.0 / r, 6)) for d, r in tgt_series if r > 0]
        try:
            src_enum = FxDataSource(raw_src)
        except ValueError:
            src_enum = ds
        return inv, src_enum

    s1, raw_s1, _ = _load_inr_series(conn, src)
    s2, raw_s2, _ = _load_inr_series(conn, tgt)
    map2 = dict(s2)
    cross: list[tuple[str, float]] = [
        (d, round(r / map2[d], 6)) for d, r in s1 if d in map2 and map2[d] > 0
    ]
    if FxDataSource.FALLBACK_SYNTHETIC.value in (raw_s1, raw_s2):
        pair_ds = FxDataSource.FALLBACK_SYNTHETIC
    else:
        pair_ds = FxDataSource.DERIVED_CROSS
    return cross, pair_ds


def _aggregate_open_invoice_exposures(conn: sqlite3.Connection, client_id: str) -> dict[str, tuple[float, float]]:
    """Aggregate open receivables and payables per currency from invoices table."""
    rows = conn.execute(
        """
        SELECT currency, direction, doc_type, gross_amount, signed_amount, paid_amount
        FROM invoices
        WHERE client_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')
        """,
        (client_id,),
    ).fetchall()
    agg: dict[str, list[float]] = {}
    for r in rows:
        ccy = r["currency"]
        if ccy not in agg:
            agg[ccy] = [0.0, 0.0]
        if r["doc_type"] == "CREDIT_NOTE":
            remaining = float(r["signed_amount"]) + float(r["paid_amount"])
        else:
            remaining = max(0.0, float(r["gross_amount"]) - float(r["paid_amount"]))
        if r["direction"] == "RECEIVABLE":
            agg[ccy][0] += remaining
        else:
            agg[ccy][1] += remaining
    return {k: (round(v[0], 2), round(v[1], 2)) for k, v in agg.items()}


def _build_holdings_items(
    conn: sqlite3.Connection,
    client_id: str,
    base_currency: str,
) -> tuple[list[FxHoldingItem], float, float]:
    """Load fx_holdings and auto-aggregate with open FX receivables/payables."""
    rows = conn.execute(
        """
        SELECT * FROM fx_holdings
        WHERE client_id = ?
        ORDER BY currency ASC
        """,
        (client_id,),
    ).fetchall()
    inv_exp = _aggregate_open_invoice_exposures(conn, client_id)
    now_iso = utcnow_iso()

    items: list[FxHoldingItem] = []
    seen_currencies: set[str] = set()
    total_held_base = 0.0
    total_net_base = 0.0

    for r in rows:
        ccy = r["currency"]
        seen_currencies.add(ccy)
        held = round(float(r["held_amount"]), 2)
        ar_amt, ap_amt = inv_exp.get(ccy, (0.0, 0.0))
        net_amt = round(held + ar_amt - ap_amt, 2)
        spot_to_base, _, _ = get_spot_rate(conn, ccy, base_currency)
        spot_val = round(held * spot_to_base, 2)
        net_val = round(net_amt * spot_to_base, 2)

        avg_cost = float(r["avg_cost_rate_inr"]) if r["avg_cost_rate_inr"] is not None else None
        unrealized: Optional[float] = None
        if avg_cost is not None and held > 0:
            spot_to_inr, _, _ = get_spot_rate(conn, ccy, "INR")
            inr_to_base, _, _ = get_spot_rate(conn, "INR", base_currency)
            unrealized = round(held * (spot_to_inr - avg_cost) * inr_to_base, 2)

        total_held_base += spot_val
        total_net_base += net_val
        items.append(
            FxHoldingItem(
                id=r["id"],
                currency=SupportedCurrency(ccy),
                held_amount=held,
                holding_type=HoldingType(r["holding_type"]),
                avg_cost_rate_inr=avg_cost,
                target_conversion_rate=(
                    float(r["target_conversion_rate"]) if r["target_conversion_rate"] is not None else None
                ),
                open_receivables_amount=ar_amt,
                open_payables_amount=ap_amt,
                net_exposure_amount=net_amt,
                spot_rate_to_base=round(spot_to_base, 4),
                spot_value_base=spot_val,
                unrealized_pnl_base=unrealized,
                notes=r["notes"],
                updated_at=r["updated_at"],
            )
        )

    # Also surface any open foreign-currency invoice pool not explicitly in fx_holdings
    for ccy, (ar_amt, ap_amt) in sorted(inv_exp.items()):
        if ccy == base_currency or ccy in seen_currencies:
            continue
        if ar_amt == 0.0 and ap_amt == 0.0:
            continue
        spot_to_base, _, _ = get_spot_rate(conn, ccy, base_currency)
        net_amt = round(ar_amt - ap_amt, 2)
        total_net_base += round(net_amt * spot_to_base, 2)
        items.append(
            FxHoldingItem(
                id=f"fxh_auto_{ccy.lower()}",
                currency=SupportedCurrency(ccy),
                held_amount=0.0,
                holding_type=HoldingType.RECEIVABLE_POOL,
                avg_cost_rate_inr=None,
                target_conversion_rate=None,
                open_receivables_amount=ar_amt,
                open_payables_amount=ap_amt,
                net_exposure_amount=net_amt,
                spot_rate_to_base=round(spot_to_base, 4),
                spot_value_base=0.0,
                unrealized_pnl_base=None,
                notes="Auto-aggregated from open multi-currency invoices",
                updated_at=now_iso,
            )
        )

    return items, round(total_held_base, 2), round(total_net_base, 2)


def get_fx_overview(
    conn: sqlite3.Connection,
    client_id: str,
    base_currency: str = "INR",
) -> FxOverviewResponse:
    """Build multi-currency spot rates overview + auto-aggregated FX holdings."""
    base = base_currency.upper()
    if base not in SUPPORTED_CURRENCIES:
        raise ApiError(
            status_code=400,
            code="INVALID_CURRENCY",
            message=f"Unsupported base currency '{base}'.",
        )

    ds, _, _, latest_dt = ensure_fx_rates_cached(conn)
    rate_items: list[FxRateOverviewItem] = []

    target_ccys = [c for c in FOREIGN_CURRENCIES if c != base]
    if base != "INR":
        target_ccys.append("INR")

    for ccy in target_ccys:
        series, pair_ds = get_pair_series(conn, ccy, base)
        if not series:
            spot = FALLBACK_FX_RATES_TO_INR.get(ccy, 1.0) / FALLBACK_FX_RATES_TO_INR.get(base, 1.0)
            vals = [spot]
        else:
            vals = [r for _, r in series]
            latest_dt = series[-1][0]
        spot = vals[-1]
        prev_1d = vals[-2] if len(vals) >= 2 else spot
        prev_7d = vals[-6] if len(vals) >= 6 else vals[0]
        prev_30d = vals[-23] if len(vals) >= 23 else vals[0]
        window_60 = vals[-60:]
        high_60 = max(window_60)
        low_60 = min(window_60)
        if high_60 > low_60:
            pct_60 = ((spot - low_60) / (high_60 - low_60)) * 100.0
        else:
            pct_60 = 50.0

        rate_items.append(
            FxRateOverviewItem(
                pair=f"{ccy}{base}",
                currency=SupportedCurrency(ccy),
                spot_rate=round(spot, 4),
                delta_24h_pct=round(((spot - prev_1d) / prev_1d) * 100.0, 2) if prev_1d else 0.0,
                delta_7d_pct=round(((spot - prev_7d) / prev_7d) * 100.0, 2) if prev_7d else 0.0,
                delta_30d_pct=round(((spot - prev_30d) / prev_30d) * 100.0, 2) if prev_30d else 0.0,
                percentile_60d=round(max(0.0, min(100.0, pct_60)), 1),
                high_60d=round(high_60, 4),
                low_60d=round(low_60, 4),
            )
        )

    holdings, total_held_base, total_net_base = _build_holdings_items(conn, client_id, base)
    return FxOverviewResponse(
        client_id=client_id,
        base_currency=SupportedCurrency(base),
        as_of_date=latest_dt,
        data_source=ds,
        rates=rate_items,
        holdings=holdings,
        total_held_value_base=total_held_base,
        total_net_exposure_base=total_net_base,
    )


def upsert_fx_holdings(
    conn: sqlite3.Connection,
    req: FxHoldingsUpsertRequest,
    actor: ActorContext,
) -> tuple[list[FxHoldingItem], float, str]:
    """Upsert FX treasury holdings by (client_id, currency, holding_type)."""
    cid = (req.client_id or actor.client_id).strip()
    if not cid:
        raise ApiError(
            status_code=400,
            code="CLIENT_REQUIRED",
            message="client_id is required to upsert FX holdings.",
            request_id=actor.request_id,
        )
    now_iso = utcnow_iso()
    with tx(conn):
        for item in req.items:
            hid = new_id("fxh")
            conn.execute(
                """
                INSERT INTO fx_holdings (
                    id, client_id, currency, held_amount, holding_type,
                    avg_cost_rate_inr, target_conversion_rate, notes, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(client_id, currency, holding_type) DO UPDATE SET
                    held_amount = excluded.held_amount,
                    avg_cost_rate_inr = COALESCE(excluded.avg_cost_rate_inr, fx_holdings.avg_cost_rate_inr),
                    target_conversion_rate = COALESCE(excluded.target_conversion_rate, fx_holdings.target_conversion_rate),
                    notes = COALESCE(excluded.notes, fx_holdings.notes),
                    updated_at = excluded.updated_at
                """,
                (
                    hid,
                    cid,
                    item.currency.value,
                    float(item.held_amount),
                    item.holding_type.value,
                    item.avg_cost_rate_inr,
                    item.target_conversion_rate,
                    item.notes,
                    now_iso,
                ),
            )
        audit_id = log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="FX_HOLDINGS_UPSERT",
            resource_type="fx_holdings",
            resource_id=cid,
            outcome=AuditOutcome.SUCCESS,
            metadata={"currencies": [i.currency.value for i in req.items]},
        )

    holdings, total_held_base, _ = _build_holdings_items(conn, cid, "INR")
    return holdings, total_held_base, audit_id


def delete_fx_holding(
    conn: sqlite3.Connection,
    holding_id: str,
    actor: ActorContext,
    *,
    client_id: Optional[str] = None,
) -> dict[str, Any]:
    """Delete an FX treasury holding record by id and log FX_HOLDING_DELETE."""
    cid_filter = (client_id if client_id is not None else actor.client_id).strip()
    if cid_filter:
        row = conn.execute(
            "SELECT * FROM fx_holdings WHERE id = ? AND client_id = ?",
            (holding_id, cid_filter),
        ).fetchone()
    else:
        row = conn.execute("SELECT * FROM fx_holdings WHERE id = ?", (holding_id,)).fetchone()

    if not row:
        raise ApiError(
            status_code=404,
            code="FX_HOLDING_NOT_FOUND",
            message=f"FX holding '{holding_id}' not found.",
            request_id=actor.request_id,
        )

    target_cid = row["client_id"]
    with tx(conn):
        conn.execute("DELETE FROM fx_holdings WHERE id = ?", (holding_id,))
        audit_id = log_audit(
            conn,
            client_id=target_cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="FX_HOLDING_DELETE",
            resource_type="fx_holdings",
            resource_id=holding_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"currency": row["currency"], "held_amount": float(row["held_amount"])},
        )

    return {
        "deleted": True,
        "holding_id": holding_id,
        "client_id": target_cid,
        "audit_log_id": audit_id,
    }


# =============================================================================
# Quantitative Ridge ML Predictor & Session Advisory
# =============================================================================


def _compute_ema_series(values: np.ndarray, span: int) -> np.ndarray:
    alpha = 2.0 / (span + 1.0)
    ema = np.empty_like(values, dtype=float)
    ema[0] = values[0]
    for i in range(1, len(values)):
        ema[i] = alpha * values[i] + (1.0 - alpha) * ema[i - 1]
    return ema


def _compute_rsi_series(values: np.ndarray, period: int = 14) -> np.ndarray:
    n = len(values)
    rsi = np.full(n, 50.0, dtype=float)
    if n < 2:
        return rsi
    deltas = np.diff(values)
    gains = np.where(deltas > 0, deltas, 0.0)
    losses = np.where(deltas < 0, -deltas, 0.0)
    for i in range(1, n):
        start = max(0, i - period)
        avg_gain = float(np.mean(gains[start:i]))
        avg_loss = float(np.mean(losses[start:i]))
        if avg_loss == 0.0:
            rsi[i] = 100.0 if avg_gain > 0.0 else 50.0
        else:
            rs = avg_gain / avg_loss
            rsi[i] = 100.0 - (100.0 / (1.0 + rs))
    return rsi


def _build_feature_vector(
    rates: list[float],
    dates: list[date],
    idx: int,
    ema5: np.ndarray,
    ema14: np.ndarray,
    ema30: np.ndarray,
    rsi14: np.ndarray,
) -> tuple[np.ndarray, float]:
    """Compute strictly backward-looking 13-feature vector at index idx."""
    log_rets = [
        math.log(rates[k] / rates[k - 1]) if k > 0 and rates[k - 1] > 0 else 0.0
        for k in range(max(0, idx - 15), idx + 1)
    ]

    def lag_ret(offset: int) -> float:
        pos = idx - offset
        if pos <= 0 or rates[pos - 1] <= 0:
            return 0.0
        return math.log(rates[pos] / rates[pos - 1])

    r_t = rates[idx]
    e5 = ema5[idx] if ema5[idx] > 0 else r_t
    e14 = ema14[idx] if ema14[idx] > 0 else r_t
    e30 = ema30[idx] if ema30[idx] > 0 else r_t

    recent_rets = log_rets[-14:] if len(log_rets) >= 2 else [0.0, 0.0]
    vol_14 = max(float(np.std(recent_rets)), 1e-4)

    wd = min(dates[idx].weekday(), 4)
    angle = 2.0 * math.pi * wd / 5.0

    vec = np.array(
        [
            lag_ret(0),
            lag_ret(1),
            lag_ret(2),
            lag_ret(3),
            lag_ret(5),
            (r_t - e5) / e5,
            (r_t - e14) / e14,
            (r_t - e30) / e30,
            (e5 - e14) / e14,
            (rsi14[idx] / 100.0) - 0.5,
            vol_14,
            math.sin(angle),
            math.cos(angle),
        ],
        dtype=float,
    )
    return vec, vol_14


def _build_session_advisory(
    source_currency: str,
    target_currency: str,
    today_converted_amount: float,
) -> FxSessionAdvisory:
    now_ist = datetime.now(IST_TZ)
    current_ist_str = now_ist.strftime("%H:%M IST (%a)")
    hm = now_ist.hour * 60 + now_ist.minute
    is_weekend = now_ist.weekday() >= 5

    is_inr_pair = "INR" in (source_currency, target_currency)
    is_apac_ccy = source_currency in ("SGD", "HKD", "THB", "PHP") or target_currency in (
        "SGD",
        "HKD",
        "THB",
        "PHP",
    )

    india_open = (not is_weekend) and (9 * 60 + 30 <= hm <= 16 * 60 + 30)
    ldn_ny_open = (not is_weekend) and (18 * 60 + 30 <= hm <= 22 * 60 + 30)
    apac_open = (not is_weekend) and (6 * 60 + 30 <= hm < 9 * 60 + 30)
    off_hours_open = is_weekend or (hm >= 22 * 60 + 30 or hm < 6 * 60 + 30)

    windows = [
        FxSessionWindow(
            window_id="INDIA_ONSHORE_CORE",
            label="India Onshore Interbank & RBI Fix",
            ist_range="09:30–16:30 IST",
            utc_range="04:00–11:00 UTC",
            liquidity_grade=LiquidityGrade.PEAK if is_inr_pair else LiquidityGrade.HIGH,
            typical_spread_bps=6.5,
            is_open_now=india_open,
            advisory_note=(
                "Optimal for USDINR, EURINR, GBPINR onshore wire & EEFC conversion near RBI 13:30 IST fix."
            ),
        ),
        FxSessionWindow(
            window_id="LDN_NY_OVERLAP",
            label="London–New York Peak Liquidity",
            ist_range="18:30–22:30 IST",
            utc_range="13:00–17:00 UTC",
            liquidity_grade=LiquidityGrade.PEAK if not is_inr_pair else LiquidityGrade.HIGH,
            typical_spread_bps=8.0,
            is_open_now=ldn_ny_open,
            advisory_note="Deepest global G10 order book for EURUSD, GBPUSD, and GIFT City IBU desks.",
        ),
        FxSessionWindow(
            window_id="APAC_MORNING",
            label="Asian Regional Session",
            ist_range="06:30–09:30 IST",
            utc_range="01:00–04:00 UTC",
            liquidity_grade=LiquidityGrade.HIGH if is_apac_ccy else LiquidityGrade.MODERATE,
            typical_spread_bps=18.0,
            is_open_now=apac_open,
            advisory_note="Suitable for SGD, HKD, THB, PHP regional trade settlement before Europe open.",
        ),
        FxSessionWindow(
            window_id="OFF_HOURS_WEEKEND",
            label="Off-Hours & Weekend Defensive Quote",
            ist_range="22:30–06:30 IST & Sat–Sun",
            utc_range="17:00–01:00 UTC & Sat–Sun",
            liquidity_grade=LiquidityGrade.LOW_OFF_HOURS,
            typical_spread_bps=65.0,
            is_open_now=off_hours_open,
            advisory_note="Avoid spot execution; banks apply wide defensive spreads. Queue a limit order for onshore open.",
        ),
    ]

    if is_inr_pair:
        rec = windows[0]
    else:
        rec = windows[1]

    savings_bps = round(windows[3].typical_spread_bps - rec.typical_spread_bps, 2)
    savings_amt = round(today_converted_amount * (savings_bps / 10000.0), 2)

    return FxSessionAdvisory(
        current_ist_time=current_ist_str,
        recommended_window_id=rec.window_id,
        recommended_window_label=rec.label,
        estimated_spread_savings_bps=savings_bps,
        estimated_spread_savings_amount=savings_amt,
        windows=windows,
    )


def predict_fx_conversion(
    conn: sqlite3.Connection,
    *,
    pair: str = "USDINR",
    amount: float = 10000.0,
    horizon_days: int = 14,
    intent: FxIntent = FxIntent.SELL_FX,
    client_id: Optional[str] = None,
) -> FxPredictionResponse:
    """Train Ridge regression over 90d FX history and emit 14d trajectory, optimal day & session advisory."""
    t0 = time.perf_counter()
    clean_pair = pair.strip().upper().replace("/", "")
    if len(clean_pair) != 6:
        raise ApiError(
            status_code=400,
            code="INVALID_FX_PAIR",
            message=f"Pair '{pair}' must be a 6-character currency code such as USDINR or EURUSD.",
        )
    src_ccy = clean_pair[:3]
    tgt_ccy = clean_pair[3:]

    raw_series, data_source = get_pair_series(conn, src_ccy, tgt_ccy)
    # Pad backward deterministically if fewer than 55 points exist
    if len(raw_series) < 55:
        first_dt = date.fromisoformat(raw_series[0][0]) if raw_series else date.today()
        base_r = raw_series[0][1] if raw_series else 1.0
        pad: list[tuple[str, float]] = []
        d = first_dt - timedelta(days=1)
        while len(pad) + len(raw_series) < 60:
            if d.weekday() < 5:
                pad.append((d.isoformat(), base_r))
            d -= timedelta(days=1)
        raw_series = list(reversed(pad)) + raw_series

    dates_list = [date.fromisoformat(d) for d, _ in raw_series]
    rates_list = [float(r) for _, r in raw_series]
    n = len(rates_list)

    arr = np.array(rates_list, dtype=float)
    ema5 = _compute_ema_series(arr, 5)
    ema14 = _compute_ema_series(arr, 14)
    ema30 = _compute_ema_series(arr, 30)
    rsi14 = _compute_rsi_series(arr, 14)

    start_idx = max(6, min(15, n - 25))
    X_rows: list[np.ndarray] = []
    y_rows: list[float] = []
    vols: list[float] = []

    for t in range(start_idx, n - 1):
        vec, v14 = _build_feature_vector(rates_list, dates_list, t, ema5, ema14, ema30, rsi14)
        X_rows.append(vec)
        y_rows.append(math.log(rates_list[t + 1] / rates_list[t]))
        vols.append(v14)

    X = np.vstack(X_rows)
    y = np.array(y_rows, dtype=float)
    latest_vol_14 = vols[-1]

    # Walk-forward validation across last 15 trading days
    val_len = min(15, max(5, len(X) // 3))
    val_start = len(X) - val_len
    preds_val: list[float] = []
    actuals_val: list[float] = []
    for k in range(val_start, len(X)):
        wf_pipe = Pipeline([("scaler", StandardScaler()), ("ridge", Ridge(alpha=10.0))])
        wf_pipe.fit(X[:k], y[:k])
        preds_val.append(float(wf_pipe.predict(X[k : k + 1])[0]))
        actuals_val.append(float(y[k]))

    preds_arr = np.array(preds_val, dtype=float)
    actuals_arr = np.array(actuals_val, dtype=float)
    residuals = actuals_arr - preds_arr

    sigma_res = max(float(np.std(residuals)), 0.5 * latest_vol_14, 1e-4)
    mae_bps = float(np.mean(np.abs(residuals)) * 10000.0)
    ss_res = float(np.sum(residuals**2))
    ss_tot = float(np.sum((actuals_arr - np.mean(actuals_arr)) ** 2))
    r2_wf = (1.0 - ss_res / ss_tot) if ss_tot > 1e-12 else 0.0
    r2_wf = max(-1.0, min(0.99, r2_wf))

    dir_hits = sum(
        1 for p, a in zip(preds_val, actuals_val) if (p >= 0.0 and a >= 0.0) or (p < 0.0 and a < 0.0)
    )
    dir_acc_pct = (dir_hits / len(preds_val)) * 100.0 if preds_val else 50.0
    model_conf = (
        50.0
        + 0.45 * (dir_acc_pct - 50.0)
        + max(0.0, r2_wf) * 18.0
        - min(latest_vol_14 * 1500.0, 12.0)
    )
    model_conf = round(max(48.0, min(92.0, model_conf)), 1)

    # Fit final Ridge pipeline on full dataset
    final_pipe = Pipeline([("scaler", StandardScaler()), ("ridge", Ridge(alpha=10.0))])
    final_pipe.fit(X, y)

    spot_rate = rates_list[-1]
    spot_date = dates_list[-1]
    today_converted_amount = round(amount * spot_rate, 2)
    tgt_to_inr = get_rate_to_inr(conn, tgt_ccy)

    # Feature explanations at today (n - 1)
    x_today, vol_today = _build_feature_vector(rates_list, dates_list, n - 1, ema5, ema14, ema30, rsi14)
    scaler: StandardScaler = final_pipe.named_steps["scaler"]
    ridge: Ridge = final_pipe.named_steps["ridge"]
    scaled_today = scaler.transform(x_today.reshape(1, -1))[0]

    explanations_all: list[FxFeatureExplanation] = []
    for j, (fname, fdesc) in enumerate(FEATURE_META):
        contrib = float(ridge.coef_[j] * scaled_today[j])
        impact_bps = round((math.exp(contrib) - 1.0) * 10000.0, 2)
        explanations_all.append(
            FxFeatureExplanation(
                feature=fname,
                impact_bps=impact_bps,
                description=f"{fdesc} ({'+' if impact_bps >= 0 else ''}{impact_bps:.1f} bps contribution)",
            )
        )
    explanations_all.sort(key=lambda item: abs(item.impact_bps), reverse=True)
    top_explanations = explanations_all[:3]

    # Iterative multi-step horizon forecast
    sim_rates = list(rates_list)
    sim_dates = list(dates_list)
    trajectory: list[FxTrajectoryPoint] = []
    for h in range(1, horizon_days + 1):
        sim_arr = np.array(sim_rates, dtype=float)
        s_e5 = _compute_ema_series(sim_arr, 5)
        s_e14 = _compute_ema_series(sim_arr, 14)
        s_e30 = _compute_ema_series(sim_arr, 30)
        s_rsi = _compute_rsi_series(sim_arr, 14)

        x_cur, v_cur = _build_feature_vector(
            sim_rates, sim_dates, len(sim_rates) - 1, s_e5, s_e14, s_e30, s_rsi
        )
        raw_pred = float(final_pipe.predict(x_cur.reshape(1, -1))[0])
        clipped_ret = max(-2.5 * v_cur, min(2.5 * v_cur, raw_pred))
        next_rate = sim_rates[-1] * math.exp(clipped_ret)
        next_date = spot_date + timedelta(days=h)

        sim_rates.append(next_rate)
        sim_dates.append(next_date)

        lower = next_rate * math.exp(-1.645 * sigma_res * math.sqrt(h))
        upper = next_rate * math.exp(1.645 * sigma_res * math.sqrt(h))

        exp_amt = round(amount * next_rate, 2)
        if intent == FxIntent.SELL_FX:
            delta_amt = round(exp_amt - today_converted_amount, 2)
        else:
            delta_amt = round(today_converted_amount - exp_amt, 2)

        exp_inr = round(exp_amt * tgt_to_inr, 2)
        delta_inr = round(delta_amt * tgt_to_inr, 2)

        trajectory.append(
            FxTrajectoryPoint(
                date=next_date.isoformat(),
                predicted_rate=round(next_rate, 4),
                lower_band=round(lower, 4),
                upper_band=round(upper, 4),
                expected_converted_amount=exp_amt,
                delta_vs_today_amount=delta_amt,
                expected_converted_inr=exp_inr,
                delta_vs_today_inr=delta_inr,
            )
        )

    t1 = trajectory[0]
    rel_t1 = (t1.predicted_rate - spot_rate) / spot_rate if spot_rate else 0.0
    if rel_t1 > 0.0005:
        t1_dir = FxDirection.UP
    elif rel_t1 < -0.0005:
        t1_dir = FxDirection.DOWN
    else:
        t1_dir = FxDirection.FLAT

    next_day_pred = FxNextDayPrediction(
        date=t1.date,
        predicted_rate=t1.predicted_rate,
        lower_band=t1.lower_band,
        upper_band=t1.upper_band,
        direction=t1_dir,
        model_confidence_pct=model_conf,
        expected_delta_bps=round(rel_t1 * 10000.0, 2),
        feature_explanations=top_explanations,
    )

    # Best day recommendation
    if intent == FxIntent.SELL_FX:
        best_idx = max(range(len(trajectory)), key=lambda idx: trajectory[idx].predicted_rate)
        best_pt = trajectory[best_idx]
        upside_bps = ((best_pt.predicted_rate - spot_rate) / spot_rate) * 10000.0
    else:
        best_idx = min(range(len(trajectory)), key=lambda idx: trajectory[idx].predicted_rate)
        best_pt = trajectory[best_idx]
        upside_bps = ((spot_rate - best_pt.predicted_rate) / spot_rate) * 10000.0

    day_offset = best_idx + 1
    half_band_bps = ((best_pt.upper_band - best_pt.lower_band) / (2.0 * spot_rate)) * 10000.0

    if day_offset == 1:
        action = FxActionRecommendation.CONVERT_NOW
        rationale = (
            f"Optimal projected window occurs immediately on the next trading day ({best_pt.date} at "
            f"{best_pt.predicted_rate:.4f}, {upside_bps:+.1f} bps vs spot); lock conversion during "
            f"peak onshore liquidity rather than carrying 2-week FX variance."
        )
    elif upside_bps < 15.0:
        action = FxActionRecommendation.CONVERT_NOW
        rationale = (
            f"Projected upside ({upside_bps:.1f} bps) is below the 15 bps variance threshold; "
            f"lock today's spot rate ({spot_rate:.4f}) during peak onshore liquidity."
        )
    elif upside_bps >= 35.0 and model_conf >= 62.0 and upside_bps >= 0.35 * half_band_bps:
        action = FxActionRecommendation.WAIT_FOR_OPTIMAL_DAY
        rationale = (
            f"Ridge model projects +{upside_bps:.1f} bps favorable move by {best_pt.date} (Day +{day_offset}) "
            f"with {model_conf:.1f}% confidence. Queue a target order near {best_pt.predicted_rate:.4f}."
        )
    else:
        action = FxActionRecommendation.TRANCHE_SPLIT_50_50
        rationale = (
            f"Moderate +{upside_bps:.1f} bps upside projected on {best_pt.date} (Day +{day_offset}) "
            f"against ±{half_band_bps:.1f} bps CI half-width. Convert 50% today and stage 50% limit order."
        )

    best_rec = FxBestDayRecommendation(
        best_date=best_pt.date,
        day_offset=day_offset,
        predicted_rate=best_pt.predicted_rate,
        action=action,
        expected_gain_amount=round(best_pt.delta_vs_today_amount, 2),
        expected_gain_pct=round(upside_bps / 100.0, 3),
        rationale=rationale,
    )

    session_adv = _build_session_advisory(src_ccy, tgt_ccy, today_converted_amount)
    hist_tail = [FxHistoricalPoint(date=d, rate=round(r, 4)) for d, r in raw_series[-30:]]

    latency_ms = int((time.perf_counter() - t0) * 1000)
    if client_id:
        with tx(conn):
            log_agent_run(
                conn,
                client_id=client_id,
                agent_type=AgentType.FX_PREDICTION,
                model_name="RidgeRegression-13F",
                model_version="v1.0-ridge-13f",
                input_summary={
                    "pair": clean_pair,
                    "amount": amount,
                    "horizon_days": horizon_days,
                    "intent": intent.value,
                    "training_points": n,
                },
                output_summary={
                    "spot_rate": round(spot_rate, 4),
                    "t1_rate": t1.predicted_rate,
                    "best_date": best_pt.date,
                    "action": action.value,
                    "data_source": data_source.value,
                },
                confidence_score=round(model_conf / 100.0, 3),
                explanation=rationale,
                latency_ms=latency_ms,
            )

    return FxPredictionResponse(
        pair=clean_pair,
        source_currency=SupportedCurrency(src_ccy),
        target_currency=SupportedCurrency(tgt_ccy),
        amount=amount,
        intent=intent,
        horizon_days=horizon_days,
        spot_rate=round(spot_rate, 4),
        spot_date=spot_date.isoformat(),
        today_converted_amount=today_converted_amount,
        next_day_prediction=next_day_pred,
        trajectory=trajectory,
        best_day_recommendation=best_rec,
        session_advisory=session_adv,
        historical_series=hist_tail,
        model_metadata=FxModelMetadata(
            algorithm="RidgeRegression",
            model_version="v1.0-ridge-13f",
            r2_walk_forward=round(r2_wf, 4),
            directional_accuracy_pct=round(dir_acc_pct, 1),
            mae_bps=round(mae_bps, 2),
            data_source=data_source,
            training_points=n,
        ),
    )


def refresh_fx_rates(conn: sqlite3.Connection, base: str = "INR") -> FxRefreshResponse:
    """Force refresh of 90d & latest ECB rates into SQLite cache."""
    base_ccy = base.upper()
    if base_ccy not in SUPPORTED_CURRENCIES:
        raise ApiError(
            status_code=400,
            code="INVALID_CURRENCY",
            message=f"Unsupported base currency '{base}'.",
        )
    ds, dates_cnt, rows_cnt, latest_dt = ensure_fx_rates_cached(conn, force_refresh=True)
    return FxRefreshResponse(
        base_currency=SupportedCurrency(base_ccy),
        synced_dates_count=dates_cnt,
        synced_rows_count=rows_cnt,
        latest_date=latest_dt,
        data_source=ds,
    )
