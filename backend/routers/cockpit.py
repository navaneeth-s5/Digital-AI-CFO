"""Cockpit, AR/AP ageing, business anomaly insights, and grounded AI CFO assistant routes."""

from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Query

from db import get_db
from models import (
    ActorRole,
    ArApAgeingResponse,
    AssistantQueryRequest,
    AssistantQueryResponse,
    BusinessInsightsResponse,
    CockpitSummaryResponse,
)
from services.assistant_service import query_cfo_assistant
from services.governance_service import ActorContext, require_roles
from services.insights_service import get_ar_ap_ageing, get_business_insights, get_cockpit_summary

router = APIRouter(prefix="/api", tags=["cockpit-insights-assistant"])


@router.get("/cockpit/summary", response_model=CockpitSummaryResponse)
def cockpit_summary(
    client_id: Optional[str] = Query(default=None),
    base: str = Query(default="INR"),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="COCKPIT_VIEW",
            resource_type="cockpit_summary",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> CockpitSummaryResponse:
    """Return MSME Digital CFO executive liquidity & alerts snapshot."""
    return get_cockpit_summary(conn, client_id or actor.client_id, base=base)


@router.get("/ar-ap/ageing", response_model=ArApAgeingResponse)
def ar_ap_ageing(
    client_id: Optional[str] = Query(default=None),
    direction: str = Query(default="ALL"),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="AR_AP_AGEING_VIEW",
            resource_type="ar_ap_ageing",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> ArApAgeingResponse:
    """Return AR/AP ageing buckets (0-30, 31-60, 61-90, 90+) and priority queue."""
    return get_ar_ap_ageing(conn, client_id or actor.client_id, direction=direction)


@router.get("/insights/business", response_model=BusinessInsightsResponse)
def business_insights(
    client_id: Optional[str] = Query(default=None),
    days: int = Query(default=90, ge=7, le=365),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="BUSINESS_INSIGHTS_VIEW",
            resource_type="business_insights",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> BusinessInsightsResponse:
    """Return revenue/expense margin trends, top cost drivers, and Z-score anomalies."""
    return get_business_insights(conn, client_id or actor.client_id, days=days, log_run=True)


@router.post("/assistant/query", response_model=AssistantQueryResponse)
def assistant_query(
    req: AssistantQueryRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.BANK_RM, ActorRole.AUDITOR),
            action="ASSISTANT_QUERY",
            resource_type="assistant",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> AssistantQueryResponse:
    """Answer CFO / RM questions grounded in SQLite state via local Ollama with deterministic fallback."""
    return query_cfo_assistant(conn, req, actor)
