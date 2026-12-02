"""Bank RM Intelligence Workspace routes (strict RBAC + synchronous consent enforcement)."""

from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Query

from db import get_db
from models import (
    ActorRole,
    RmActionRequest,
    RmActionResponse,
    RmClientBriefResponse,
    RmPortfolioResponse,
)
from services.governance_service import ActorContext, require_roles
from services.insights_service import (
    execute_rm_action,
    get_rm_client_brief,
    get_rm_portfolio,
)

router = APIRouter(prefix="/api/rm", tags=["bank-rm-workspace"])


@router.get("/portfolio", response_model=RmPortfolioResponse)
def rm_portfolio(
    rm_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.BANK_RM, ActorRole.AUDITOR),
            action="RM_ACCESS_DENIED",
            resource_type="rm_portfolio",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> RmPortfolioResponse:
    """Return assigned MSME portfolio for Bank RM; redacts financial metrics when consent is not ACTIVE."""
    return get_rm_portfolio(conn, (rm_id or "").strip() or "ALL", actor)


@router.get("/clients/{client_id}/brief", response_model=RmClientBriefResponse)
def rm_client_brief(
    client_id: str,
    use_llm: bool = Query(default=True),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.BANK_RM, ActorRole.AUDITOR),
            action="RM_ACCESS_DENIED",
            resource_type="rm_client_brief",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> RmClientBriefResponse:
    """Return consent-gated explainable Bank RM conversation brief (403 if consent revoked/missing)."""
    return get_rm_client_brief(conn, client_id, actor, use_llm=use_llm)


@router.post("/clients/{client_id}/actions", response_model=RmActionResponse)
def rm_client_action(
    client_id: str,
    req: RmActionRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.BANK_RM,),
            action="RM_REFERRAL_UPDATE",
            resource_type="working_capital_referral",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> RmActionResponse:
    """Advance a customer-approved working-capital referral in the Bank RM workflow."""
    return execute_rm_action(conn, client_id, req, actor)
