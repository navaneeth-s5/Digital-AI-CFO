"""FX intelligence overview, multi-currency holdings, Ridge conversion predictor, and ECB refresh."""

from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Query

from db import get_db
from models import (
    ActorRole,
    FxHoldingsUpsertRequest,
    FxHoldingsUpsertResponse,
    FxIntent,
    FxOverviewResponse,
    FxPredictionResponse,
    FxRefreshResponse,
)
from services.fx_service import (
    delete_fx_holding,
    get_fx_overview,
    predict_fx_conversion,
    refresh_fx_rates,
    upsert_fx_holdings,
)
from services.governance_service import ActorContext, require_roles

router = APIRouter(prefix="/api/fx", tags=["fx-studio"])


@router.get("/overview", response_model=FxOverviewResponse)
def fx_overview(
    client_id: Optional[str] = Query(default=None),
    base: str = Query(default="INR"),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="FX_OVERVIEW_VIEW",
            resource_type="fx_overview",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> FxOverviewResponse:
    """Return live/cached spot FX rates, 60d percentiles, and auto-aggregated FX holdings."""
    return get_fx_overview(conn, client_id or actor.client_id, base_currency=base)


@router.post("/holdings", response_model=FxHoldingsUpsertResponse)
def post_fx_holdings(
    req: FxHoldingsUpsertRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="FX_HOLDINGS_UPSERT",
            resource_type="fx_holdings",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> FxHoldingsUpsertResponse:
    """Upsert FX treasury balances and return auto-aggregated holdings."""
    holdings, total_base, audit_id = upsert_fx_holdings(conn, req, actor)
    return FxHoldingsUpsertResponse(
        client_id=(req.client_id or actor.client_id).strip(),
        holdings=holdings,
        total_held_value_base=total_base,
        audit_log_id=audit_id,
    )


@router.delete("/holdings/{holding_id}")
def remove_fx_holding(
    holding_id: str,
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="FX_HOLDING_DELETE",
            resource_type="fx_holdings",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict[str, object]:
    """Delete an FX holding record (MSME_OWNER or MSME_FINANCE)."""
    return delete_fx_holding(conn, holding_id, actor, client_id=client_id)


@router.get("/predict", response_model=FxPredictionResponse)
def fx_predict(
    pair: str = Query(default="USDINR"),
    amount: float = Query(default=10000.0, gt=0),
    horizon: int = Query(default=14, ge=1, le=30),
    intent: FxIntent = Query(default=FxIntent.SELL_FX),
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="FX_PREDICT",
            resource_type="fx_prediction",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> FxPredictionResponse:
    """Run Ridge regression 14d trajectory forecast, optimal day action, and IST/UTC session advisory."""
    return predict_fx_conversion(
        conn,
        pair=pair,
        amount=amount,
        horizon_days=horizon,
        intent=intent,
        client_id=client_id or actor.client_id,
    )


@router.post("/refresh", response_model=FxRefreshResponse)
def fx_refresh(
    base: str = Query(default="INR"),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="FX_RATES_REFRESH",
            resource_type="fx_rates_cache",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> FxRefreshResponse:
    """Refresh 90-day & latest quotes from Frankfurter ECB API into SQLite cache."""
    return refresh_fx_rates(conn, base=base)
