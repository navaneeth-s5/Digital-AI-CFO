"""Working-capital gap sizing and customer-approved bank referral lifecycle routes."""

from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Query, status

from db import get_db
from models import (
    ActorRole,
    WorkingCapitalGapResponse,
    WorkingCapitalReferralApproveRequest,
    WorkingCapitalReferralCreateRequest,
    WorkingCapitalReferralDeclineRequest,
    WorkingCapitalReferralRecord,
)
from services.governance_service import ActorContext, require_roles
from services.insights_service import (
    approve_working_capital_referral,
    create_working_capital_referral,
    decline_working_capital_referral,
    get_working_capital_gap,
)

router = APIRouter(prefix="/api/working-capital", tags=["working-capital"])


@router.get("/gap", response_model=WorkingCapitalGapResponse)
def working_capital_gap(
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="WC_GAP_VIEW",
            resource_type="working_capital_gap",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> WorkingCapitalGapResponse:
    """Return 30d/180d cash gap, eligible receivables collateral, recommended facility & referrals."""
    return get_working_capital_gap(conn, client_id or actor.client_id)


@router.get("/referrals", response_model=list[WorkingCapitalReferralRecord])
def list_referrals(
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="WC_REFERRALS_LIST",
            resource_type="working_capital_referral",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[WorkingCapitalReferralRecord]:
    """List working-capital referrals for the MSME."""
    return get_working_capital_gap(conn, client_id or actor.client_id).referrals


@router.post("/referrals", response_model=WorkingCapitalReferralRecord, status_code=status.HTTP_201_CREATED)
def post_referral(
    req: WorkingCapitalReferralCreateRequest = WorkingCapitalReferralCreateRequest(),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="WC_REFERRAL_DRAFT",
            resource_type="working_capital_referral",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> WorkingCapitalReferralRecord:
    """Create a DRAFT_SUGGESTION working-capital referral backed by WC_GAP_ADVISOR telemetry."""
    return create_working_capital_referral(conn, req, actor)


@router.post("/referrals/{referral_id}/approve", response_model=WorkingCapitalReferralRecord)
def approve_referral(
    referral_id: str,
    req: WorkingCapitalReferralApproveRequest = WorkingCapitalReferralApproveRequest(),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER,),
            action="WC_REFERRAL_APPROVE",
            resource_type="working_capital_referral",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> WorkingCapitalReferralRecord:
    """Explicit MSME_OWNER approval: creates ACTIVE BANK_RM consent and sends referral to RM."""
    return approve_working_capital_referral(conn, referral_id, req, actor)


@router.post("/referrals/{referral_id}/decline", response_model=WorkingCapitalReferralRecord)
def decline_referral(
    referral_id: str,
    req: WorkingCapitalReferralDeclineRequest = WorkingCapitalReferralDeclineRequest(),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="WC_REFERRAL_DECLINE",
            resource_type="working_capital_referral",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> WorkingCapitalReferralRecord:
    """Decline a working-capital referral suggestion."""
    return decline_working_capital_referral(conn, referral_id, req, actor)
