"""Cash-flow forecasting routes (30-day & 180-day projections with confidence bands)."""

from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Query

from db import get_db
from models import ActorRole, CashflowForecastResponse
from services.forecast_service import compute_cashflow_forecast
from services.governance_service import ActorContext, require_roles

router = APIRouter(prefix="/api/forecast", tags=["cashflow-forecast"])


@router.get("/cashflow", response_model=CashflowForecastResponse)
def cashflow_forecast(
    client_id: Optional[str] = Query(default=None),
    horizon: int = Query(default=30, ge=1, le=180),
    scenario: str = Query(default="BASE"),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="CASHFLOW_FORECAST_VIEW",
            resource_type="cashflow_forecast",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> CashflowForecastResponse:
    """Return 30-day or 180-day projected daily cash balance, confidence bands, and shortfall alerts."""
    return compute_cashflow_forecast(
        conn,
        client_id=client_id or actor.client_id,
        horizon_days=horizon,
        scenario=scenario,
        log_run=True,
    )
