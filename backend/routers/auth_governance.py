"""Health, governance consents, agent runs, immutable audit trail, and LLM config routes."""

from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel

from db import get_db, tx
from models import (
    ActorRole,
    AgentRunRecord,
    AuditLogRecord,
    AuditOutcome,
    ConsentCreateRequest,
    ConsentCreateResponse,
    ConsentRecord,
    ConsentRevokeRequest,
    ConsentRevokeResponse,
    FactoryResetRequest,
    FactoryResetResponse,
    HealthResponse,
)
from services.fx_service import ensure_fx_rates_cached
from services.governance_service import (
    ActorContext,
    ApiError,
    create_consent,
    factory_reset,
    list_agent_runs,
    list_audit_logs,
    list_consents,
    log_audit,
    require_roles,
    revoke_consent,
)
from services.llm_service import probe_ollama_status, set_llm_runtime_mode
from services.ocr_service import check_ocr_engines_available

router = APIRouter(prefix="/api", tags=["health-and-governance"])


class LlmConfigRequest(BaseModel):
    use_local_ollama: bool = True


@router.get("/health", response_model=HealthResponse)
def health_check(conn: sqlite3.Connection = Depends(get_db)) -> HealthResponse:
    """Return runtime status of SQLite WAL DB, OCR engines, ML predictor, FX feed, and local Ollama."""
    conn.execute("SELECT 1;").fetchone()
    ocr_status = check_ocr_engines_available()
    fx_ds, _, _, _ = ensure_fx_rates_cached(conn)
    llm_status = probe_ollama_status(timeout=1.2)
    return HealthResponse(
        status="ok",
        database="sqlite_wal_ready",
        ocr_engines=ocr_status,
        ml_engine="scikit-learn_ridge_ready",
        fx_feed_mode=fx_ds.value,
        llm_provider=llm_status,
    )


@router.post("/governance/llm-config")
def update_llm_config(
    req: LlmConfigRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.AUDITOR),
            action="LLM_CONFIG_UPDATE",
            resource_type="llm_config",
        )
    ),
) -> dict[str, object]:
    """Toggle local Ollama LLM usage at runtime and return live status."""
    set_llm_runtime_mode(req.use_local_ollama)
    return {
        "updated_by": actor.actor_id,
        "use_local_ollama": req.use_local_ollama,
        "llm_provider": probe_ollama_status(timeout=1.5),
    }


@router.get("/governance/consents", response_model=list[ConsentRecord])
def get_consents(
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR, ActorRole.BANK_RM),
            action="CONSENT_LIST",
            resource_type="consent",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[ConsentRecord]:
    """List customer consent records for a client."""
    cid = client_id or actor.client_id
    return list_consents(conn, cid)


@router.post("/governance/consents", response_model=ConsentCreateResponse, status_code=status.HTTP_201_CREATED)
def post_consent(
    req: ConsentCreateRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER,),
            action="CONSENT_GRANT",
            resource_type="consent",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> ConsentCreateResponse:
    """Grant a new scoped customer consent (MSME_OWNER only)."""
    consent, audit_id = create_consent(conn, req, actor)
    return ConsentCreateResponse(consent=consent, audit_log_id=audit_id)


@router.post("/governance/consents/{consent_id}/revoke", response_model=ConsentRevokeResponse)
def post_revoke_consent(
    consent_id: str,
    req: ConsentRevokeRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER,),
            action="CONSENT_REVOKE",
            resource_type="consent",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> ConsentRevokeResponse:
    """Synchronously revoke an active consent (MSME_OWNER only)."""
    consent, audit_id = revoke_consent(conn, consent_id, req.reason, actor)
    return ConsentRevokeResponse(consent=consent, audit_log_id=audit_id)


@router.get("/governance/agent-runs", response_model=list[AgentRunRecord])
def get_agent_runs(
    client_id: Optional[str] = Query(default=None),
    agent_type: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR, ActorRole.BANK_RM),
            action="AGENT_RUNS_LIST",
            resource_type="agent_runs",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[AgentRunRecord]:
    """Return AI/ML execution telemetry logs."""
    cid = client_id or actor.client_id
    return list_agent_runs(conn, cid, agent_type=agent_type or None, limit=limit)


@router.get("/governance/audit-logs", response_model=list[AuditLogRecord])
def get_audit_logs(
    client_id: Optional[str] = Query(default=None),
    actor_role: Optional[str] = Query(default=None),
    outcome: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR, ActorRole.BANK_RM),
            action="AUDIT_LOGS_LIST",
            resource_type="audit_logs",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[AuditLogRecord]:
    """Return chronological append-only governance audit logs."""
    cid = client_id or actor.client_id
    return list_audit_logs(
        conn,
        cid,
        actor_role=actor_role or None,
        outcome=outcome or None,
        limit=limit,
        viewer_role=actor.actor_role,
    )


@router.post("/governance/factory-reset", response_model=FactoryResetResponse)
def post_factory_reset(
    req: FactoryResetRequest = FactoryResetRequest(),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.AUDITOR),
            action="FACTORY_RESET",
            resource_type="system",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> FactoryResetResponse:
    """Clear all business tables and uploaded files (requires confirm=true; MSME_OWNER or AUDITOR)."""
    return factory_reset(conn, req, actor)


class PeriodLockRequest(BaseModel):
    client_id: str
    period_lock_date: Optional[str] = None


@router.post("/governance/period-lock")
def post_period_lock(
    req: PeriodLockRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER,),
            action="PERIOD_LOCK_UPDATE",
            resource_type="rm_clients",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict:
    """Update rm_clients.period_lock_date (MSME_OWNER only) and log PERIOD_LOCK_UPDATE."""
    cid = req.client_id.strip()
    row = conn.execute("SELECT client_id FROM rm_clients WHERE client_id = ?", (cid,)).fetchone()
    if not row:
        raise ApiError(
            status_code=404,
            code="CLIENT_NOT_FOUND",
            message=f"Organization '{cid}' not found.",
            request_id=actor.request_id,
        )
    lock_date = req.period_lock_date.strip() if req.period_lock_date and req.period_lock_date.strip() else None
    with tx(conn):
        conn.execute("UPDATE rm_clients SET period_lock_date = ? WHERE client_id = ?", (lock_date, cid))
        log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="PERIOD_LOCK_UPDATE",
            resource_type="rm_clients",
            resource_id=cid,
            outcome=AuditOutcome.SUCCESS,
            metadata={"period_lock_date": lock_date},
        )
    return {"client_id": cid, "period_lock_date": lock_date, "status": "UPDATED"}
