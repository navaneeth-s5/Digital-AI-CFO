"""RBAC enforcement, synchronous consent gating, audit logging, and AI agent telemetry."""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import Depends, Header

from config import DEFAULT_ACTOR_ID, DEFAULT_ACTOR_ROLE, DEFAULT_CLIENT_ID, DEFAULT_RM_ID
from db import get_connection, get_db, tx
from models import (
    ActorRole,
    AgentRunRecord,
    AgentType,
    AuditLogRecord,
    AuditOutcome,
    ConsentCreateRequest,
    ConsentRecord,
    ConsentScope,
    ConsentStatus,
    FactoryResetRequest,
    FactoryResetResponse,
    GranteeRole,
    HumanReviewStatus,
)


def utcnow_iso() -> str:
    """Return current UTC timestamp formatted as ISO-8601 Z string."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def new_id(prefix: str) -> str:
    """Generate a compact prefixed UUID identifier."""
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


class ApiError(Exception):
    """Structured domain/HTTP error mapped to ErrorResponse envelope."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: Optional[dict[str, Any]] = None,
        request_id: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details or {}
        self.request_id = request_id or new_id("req")


@dataclass(frozen=True)
class ActorContext:
    """Request-scoped authenticated/assumed actor & tenant context."""

    actor_role: ActorRole
    actor_id: str
    client_id: str
    request_id: str


def _default_actor_id_for_role(role: ActorRole) -> str:
    if role == ActorRole.BANK_RM:
        return DEFAULT_RM_ID
    if role == ActorRole.AUDITOR:
        return "aud_compliance"
    if role == ActorRole.MSME_FINANCE:
        return "usr_finance"
    if role == ActorRole.SYSTEM:
        return "sys_cfo_engine"
    return DEFAULT_ACTOR_ID


def get_actor_context(
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    x_actor_role: Optional[str] = Header(default=None, alias="X-Actor-Role"),
    x_actor_id: Optional[str] = Header(default=None, alias="X-Actor-Id"),
    x_client_id: Optional[str] = Header(default=None, alias="X-Client-Id"),
) -> ActorContext:
    """Validate Authorization Bearer token against auth_sessions + users.

    Falls back to X-Actor-* headers ONLY when SME_CFO_ALLOW_HEADER_AUTH=1 (for unit tests).
    """
    if authorization and authorization.strip().lower().startswith("bearer "):
        token = authorization.strip()[7:].strip()
        if token:
            from db import get_connection
            from services.auth_service import get_user_by_token

            conn = get_connection()
            try:
                user = get_user_by_token(conn, token)
            finally:
                conn.close()
            if user is None:
                raise ApiError(
                    status_code=401,
                    code="UNAUTHORIZED",
                    message="Invalid or expired Bearer token.",
                )
            return ActorContext(
                actor_role=user.role,
                actor_id=user.id,
                client_id=(x_client_id or "").strip() or user.client_id,
                request_id=new_id("req"),
            )

    if os.environ.get("SME_CFO_ALLOW_HEADER_AUTH", "").strip() == "1":
        raw_role = (x_actor_role or DEFAULT_ACTOR_ROLE).strip().upper()
        try:
            role = ActorRole(raw_role)
        except ValueError as exc:
            raise ApiError(
                status_code=400,
                code="INVALID_ACTOR_ROLE",
                message=f"Unsupported X-Actor-Role '{raw_role}'.",
                details={"allowed_roles": [r.value for r in ActorRole]},
            ) from exc

        actor_id = (x_actor_id or "").strip() or _default_actor_id_for_role(role)
        client_id = (x_client_id or "").strip() or DEFAULT_CLIENT_ID
        return ActorContext(
            actor_role=role,
            actor_id=actor_id,
            client_id=client_id,
            request_id=new_id("req"),
        )

    raise ApiError(
        status_code=401,
        code="UNAUTHORIZED",
        message="Missing or invalid Authorization Bearer token.",
    )


def log_audit(
    conn: sqlite3.Connection,
    *,
    client_id: str,
    actor_id: str,
    actor_role: ActorRole | str,
    action: str,
    resource_type: str,
    resource_id: Optional[str] = None,
    consent_id: Optional[str] = None,
    outcome: AuditOutcome | str = AuditOutcome.SUCCESS,
    metadata: Optional[dict[str, Any]] = None,
    durable: bool = False,
) -> str:
    """Insert an append-only row into audit_logs.

    When durable=True and no outer transaction is active, commits on a fresh connection
    so security denial events persist regardless of exception propagation.
    """
    audit_id = new_id("aud")
    role_val = actor_role.value if isinstance(actor_role, ActorRole) else str(actor_role)
    outcome_val = outcome.value if isinstance(outcome, AuditOutcome) else str(outcome)
    now = utcnow_iso()
    payload = (
        audit_id,
        client_id,
        actor_id,
        role_val,
        action,
        resource_type,
        resource_id,
        consent_id,
        outcome_val,
        json.dumps(metadata or {}, default=str),
        now,
    )
    sql = """
        INSERT INTO audit_logs (
            id, client_id, actor_id, actor_role, action,
            resource_type, resource_id, consent_id, outcome, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """
    if durable and conn.in_transaction:
        temp_conn = get_connection()
        try:
            with tx(temp_conn):
                temp_conn.execute(sql, payload)
        finally:
            temp_conn.close()
    elif durable:
        with tx(conn):
            conn.execute(sql, payload)
    else:
        conn.execute(sql, payload)
    return audit_id


def log_agent_run(
    conn: sqlite3.Connection,
    *,
    client_id: str,
    agent_type: AgentType | str,
    model_name: str,
    model_version: str,
    explanation: str,
    input_summary: Optional[dict[str, Any]] = None,
    output_summary: Optional[dict[str, Any]] = None,
    confidence_score: Optional[float] = None,
    consent_id: Optional[str] = None,
    human_review_status: HumanReviewStatus | str = HumanReviewStatus.NOT_REQUIRED,
    latency_ms: int = 0,
    durable: bool = False,
) -> str:
    """Persist an AI/ML execution telemetry record in agent_runs."""
    run_id = new_id("run")
    atype = agent_type.value if isinstance(agent_type, AgentType) else str(agent_type)
    hr_status = (
        human_review_status.value
        if isinstance(human_review_status, HumanReviewStatus)
        else str(human_review_status)
    )
    now = utcnow_iso()
    payload = (
        run_id,
        client_id,
        atype,
        model_name,
        model_version,
        consent_id,
        json.dumps(input_summary or {}, default=str),
        json.dumps(output_summary or {}, default=str),
        confidence_score,
        explanation,
        hr_status,
        max(0, int(latency_ms)),
        now,
    )
    sql = """
        INSERT INTO agent_runs (
            id, client_id, agent_type, model_name, model_version, consent_id,
            input_summary_json, output_summary_json, confidence_score,
            explanation, human_review_status, latency_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """
    if durable and not conn.in_transaction:
        with tx(conn):
            conn.execute(sql, payload)
    else:
        conn.execute(sql, payload)
    return run_id


def enforce_roles(
    conn: sqlite3.Connection,
    actor: ActorContext,
    allowed_roles: tuple[ActorRole, ...],
    *,
    action: str,
    resource_type: str,
    client_id: Optional[str] = None,
    resource_id: Optional[str] = None,
) -> None:
    """Enforce RBAC role policy; on failure write DENIED audit_log and raise ApiError 403."""
    if actor.actor_role in allowed_roles:
        return
    target_client = client_id or actor.client_id
    log_audit(
        conn,
        client_id=target_client,
        actor_id=actor.actor_id,
        actor_role=actor.actor_role,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        outcome=AuditOutcome.DENIED,
        metadata={
            "reason": "RBAC_ROLE_FORBIDDEN",
            "allowed_roles": [r.value for r in allowed_roles],
            "actual_role": actor.actor_role.value,
        },
        durable=True,
    )
    raise ApiError(
        status_code=403,
        code="RBAC_FORBIDDEN",
        message=(
            f"Role {actor.actor_role.value} is not permitted to perform {action} "
            f"on {resource_type}."
        ),
        details={
            "actor_role": actor.actor_role.value,
            "allowed_roles": [r.value for r in allowed_roles],
            "action": action,
        },
        request_id=actor.request_id,
    )


def require_roles(
    allowed_roles: tuple[ActorRole, ...],
    *,
    action: str,
    resource_type: str,
):
    """FastAPI dependency factory enforcing strict RBAC at endpoint entry."""

    def _dependency(
        actor: ActorContext = Depends(get_actor_context),
        conn: sqlite3.Connection = Depends(get_db),
    ) -> ActorContext:
        enforce_roles(
            conn,
            actor,
            allowed_roles,
            action=action,
            resource_type=resource_type,
        )
        return actor

    return _dependency


def row_to_consent(row: sqlite3.Row) -> ConsentRecord:
    """Convert a SQLite consents row into a ConsentRecord DTO."""
    scopes_raw = json.loads(row["scopes_json"] or "[]")
    scopes = [ConsentScope(s) for s in scopes_raw]
    return ConsentRecord(
        id=row["id"],
        client_id=row["client_id"],
        grantee_role=GranteeRole(row["grantee_role"]),
        purpose=row["purpose"],
        scopes=scopes,
        status=ConsentStatus(row["status"]),
        granted_by=row["granted_by"],
        granted_at=row["granted_at"],
        expires_at=row["expires_at"],
        revoked_at=row["revoked_at"],
        revocation_reason=row["revocation_reason"],
    )


def find_latest_consent(
    conn: sqlite3.Connection,
    client_id: str,
    grantee_role: str = "BANK_RM",
) -> Optional[ConsentRecord]:
    """Return the most recently granted consent for a client and grantee role."""
    row = conn.execute(
        """
        SELECT * FROM consents
        WHERE client_id = ? AND grantee_role = ?
        ORDER BY granted_at DESC, rowid DESC
        LIMIT 1
        """,
        (client_id, grantee_role),
    ).fetchone()
    return row_to_consent(row) if row else None


def check_active_consent(
    conn: sqlite3.Connection,
    client_id: str,
    grantee_role: str = "BANK_RM",
    required_scope: str = "SUMMARY_KPI",
) -> tuple[Optional[ConsentRecord], str, Optional[str]]:
    """Inspect active consent status without raising.

    Returns (active_consent_or_None, status_label, latest_consent_id_if_any).
    status_label is one of ACTIVE, REVOKED, EXPIRED, MISSING.
    """
    now_iso = utcnow_iso()
    rows = conn.execute(
        """
        SELECT * FROM consents
        WHERE client_id = ? AND grantee_role = ?
        ORDER BY granted_at DESC, rowid DESC
        """,
        (client_id, grantee_role),
    ).fetchall()

    if not rows:
        return None, "MISSING", None

    for r in rows:
        consent = row_to_consent(r)
        if (
            consent.status == ConsentStatus.ACTIVE
            and consent.expires_at > now_iso
            and required_scope in [s.value for s in consent.scopes]
        ):
            return consent, "ACTIVE", consent.id

    latest = row_to_consent(rows[0])
    if latest.status == ConsentStatus.REVOKED:
        return None, "REVOKED", latest.id
    if latest.status == ConsentStatus.EXPIRED or latest.expires_at <= now_iso:
        return None, "EXPIRED", latest.id
    return None, "MISSING", latest.id


def require_active_consent(
    conn: sqlite3.Connection,
    client_id: str,
    grantee_role: str = "BANK_RM",
    required_scope: str = "SUMMARY_KPI",
    *,
    actor: Optional[ActorContext] = None,
    action: str = "RM_BRIEF_VIEW",
    resource_type: str = "rm_client_brief",
) -> ConsentRecord:
    """Synchronously enforce active customer consent; log DENIED and raise 403 if missing/revoked."""
    consent, status_label, latest_id = check_active_consent(
        conn,
        client_id=client_id,
        grantee_role=grantee_role,
        required_scope=required_scope,
    )
    if consent is not None:
        return consent

    if status_label == "REVOKED":
        code = "CONSENT_REVOKED"
        msg = (
            f"Active consent with scope {required_scope} is required for {grantee_role} "
            f"access to {client_id}; consent was revoked."
        )
    elif status_label == "EXPIRED":
        code = "CONSENT_EXPIRED"
        msg = (
            f"Consent for {grantee_role} access to {client_id} has expired "
            f"(requires scope {required_scope})."
        )
    else:
        code = "CONSENT_REQUIRED"
        msg = (
            f"Active consent with scope {required_scope} is required for {grantee_role} "
            f"access to {client_id}."
        )

    log_audit(
        conn,
        client_id=client_id,
        actor_id=actor.actor_id if actor else "system_guard",
        actor_role=actor.actor_role if actor else ActorRole.BANK_RM,
        action=action,
        resource_type=resource_type,
        resource_id=client_id,
        consent_id=latest_id,
        outcome=AuditOutcome.DENIED,
        metadata={
            "code": code,
            "required_scope": required_scope,
            "grantee_role": grantee_role,
            "consent_status": status_label,
        },
        durable=True,
    )
    raise ApiError(
        status_code=403,
        code=code,
        message=msg,
        details={
            "client_id": client_id,
            "required_scope": required_scope,
            "grantee_role": grantee_role,
            "consent_status": status_label,
        },
        request_id=actor.request_id if actor else None,
    )


def create_consent(
    conn: sqlite3.Connection,
    req: ConsentCreateRequest,
    actor: ActorContext,
) -> tuple[ConsentRecord, str]:
    """Create a new ACTIVE customer consent record and audit entry atomically."""
    cid = (req.client_id or actor.client_id).strip()
    client_row = conn.execute(
        "SELECT client_id FROM rm_clients WHERE client_id = ?",
        (cid,),
    ).fetchone()
    if not client_row:
        raise ApiError(
            status_code=404,
            code="CLIENT_NOT_FOUND",
            message=f"Client '{cid}' not found.",
            request_id=actor.request_id,
        )

    consent_id = new_id("cons")
    now = datetime.now(timezone.utc)
    granted_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    expires_at = (now + timedelta(days=req.duration_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    scopes_list = [s.value for s in req.scopes]

    with tx(conn):
        conn.execute(
            """
            INSERT INTO consents (
                id, client_id, grantee_role, purpose, scopes_json,
                status, granted_by, granted_at, expires_at, revoked_at, revocation_reason
            ) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, NULL, NULL)
            """,
            (
                consent_id,
                cid,
                req.grantee_role.value,
                req.purpose,
                json.dumps(scopes_list),
                actor.actor_id,
                granted_at,
                expires_at,
            ),
        )
        audit_id = log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="CONSENT_GRANT",
            resource_type="consent",
            resource_id=consent_id,
            consent_id=consent_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"grantee_role": req.grantee_role.value, "scopes": scopes_list},
        )

    row = conn.execute("SELECT * FROM consents WHERE id = ?", (consent_id,)).fetchone()
    return row_to_consent(row), audit_id


def revoke_consent(
    conn: sqlite3.Connection,
    consent_id: str,
    reason: str,
    actor: ActorContext,
) -> tuple[ConsentRecord, str]:
    """Synchronously revoke an existing consent record and record audit entry."""
    existing = conn.execute("SELECT * FROM consents WHERE id = ?", (consent_id,)).fetchone()
    if not existing:
        raise ApiError(
            status_code=404,
            code="CONSENT_NOT_FOUND",
            message=f"Consent '{consent_id}' not found.",
            request_id=actor.request_id,
        )

    now_iso = utcnow_iso()
    with tx(conn):
        conn.execute(
            """
            UPDATE consents
            SET status = 'REVOKED', revoked_at = ?, revocation_reason = ?
            WHERE id = ?
            """,
            (now_iso, reason, consent_id),
        )
        audit_id = log_audit(
            conn,
            client_id=existing["client_id"],
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="CONSENT_REVOKE",
            resource_type="consent",
            resource_id=consent_id,
            consent_id=consent_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"reason": reason, "grantee_role": existing["grantee_role"]},
        )

    updated = conn.execute("SELECT * FROM consents WHERE id = ?", (consent_id,)).fetchone()
    return row_to_consent(updated), audit_id


def list_consents(conn: sqlite3.Connection, client_id: str) -> list[ConsentRecord]:
    """Return all consent records for a client ordered newest first."""
    rows = conn.execute(
        """
        SELECT * FROM consents
        WHERE client_id = ?
        ORDER BY granted_at DESC, rowid DESC
        """,
        (client_id,),
    ).fetchall()
    return [row_to_consent(r) for r in rows]


def list_agent_runs(
    conn: sqlite3.Connection,
    client_id: str,
    agent_type: Optional[str] = None,
    limit: int = 50,
) -> list[AgentRunRecord]:
    """Return AI/ML agent telemetry runs for a client."""
    sql = "SELECT * FROM agent_runs WHERE client_id = ?"
    params: list[Any] = [client_id]
    if agent_type:
        sql += " AND agent_type = ?"
        params.append(agent_type)
    sql += " ORDER BY created_at DESC, rowid DESC LIMIT ?"
    params.append(max(1, min(limit, 500)))
    rows = conn.execute(sql, params).fetchall()
    return [
        AgentRunRecord(
            id=r["id"],
            client_id=r["client_id"],
            agent_type=AgentType(r["agent_type"]),
            model_name=r["model_name"],
            model_version=r["model_version"],
            consent_id=r["consent_id"],
            input_summary=json.loads(r["input_summary_json"] or "{}"),
            output_summary=json.loads(r["output_summary_json"] or "{}"),
            confidence_score=r["confidence_score"],
            explanation=r["explanation"],
            human_review_status=HumanReviewStatus(r["human_review_status"]),
            latency_ms=r["latency_ms"],
            created_at=r["created_at"],
        )
        for r in rows
    ]


def list_audit_logs(
    conn: sqlite3.Connection,
    client_id: str,
    actor_role: Optional[str] = None,
    outcome: Optional[str] = None,
    limit: int = 100,
    viewer_role: Optional[ActorRole] = None,
) -> list[AuditLogRecord]:
    """Return chronological immutable audit logs for a client."""
    sql = "SELECT * FROM audit_logs WHERE client_id = ?"
    params: list[Any] = [client_id]
    if actor_role:
        sql += " AND actor_role = ?"
        params.append(actor_role)
    if outcome:
        sql += " AND outcome = ?"
        params.append(outcome)
    if viewer_role == ActorRole.BANK_RM:
        # Scoped visibility for Bank RM: RM actions, consent actions, and referral actions
        sql += " AND (actor_role = 'BANK_RM' OR resource_type IN ('consent', 'working_capital_referral', 'rm_client_brief', 'rm_portfolio'))"
    sql += " ORDER BY created_at DESC, rowid DESC LIMIT ?"
    params.append(max(1, min(limit, 500)))
    rows = conn.execute(sql, params).fetchall()
    return [
        AuditLogRecord(
            id=r["id"],
            client_id=r["client_id"],
            actor_id=r["actor_id"],
            actor_role=ActorRole(r["actor_role"]),
            action=r["action"],
            resource_type=r["resource_type"],
            resource_id=r["resource_id"],
            consent_id=r["consent_id"],
            outcome=AuditOutcome(r["outcome"]),
            metadata=json.loads(r["metadata_json"] or "{}"),
            created_at=r["created_at"],
        )
        for r in rows
    ]


def factory_reset(
    conn: sqlite3.Connection,
    req: FactoryResetRequest,
    actor: ActorContext,
    *,
    upload_dir: Optional[Path] = None,
) -> FactoryResetResponse:
    """Atomically wipe all business tables and uploaded invoice files, restoring factory-clean state."""
    if not req.confirm:
        raise ApiError(
            status_code=400,
            code="RESET_CONFIRMATION_REQUIRED",
            message="Factory reset requires explicit confirmation: {'confirm': true}.",
            request_id=actor.request_id,
        )

    tables_to_clear: tuple[str, ...] = (
        "working_capital_referrals",
        "bank_transactions",
        "bank_statements_batches",
        "invoices",
        "fx_holdings",
        "consents",
        "agent_runs",
        "audit_logs",
        "accounts",
        "rm_clients",
    )

    if upload_dir is None:
        env_upload = os.environ.get("SME_CFO_UPLOADED_INVOICES_DIR")
        if env_upload:
            target_dir = Path(env_upload)
        else:
            from services import ocr_service

            target_dir = Path(ocr_service.UPLOADED_INVOICES_DIR)
    else:
        target_dir = Path(upload_dir)

    cleared_counts: dict[str, int] = {}
    removed_files = 0

    with tx(conn):
        for tbl in tables_to_clear:
            cnt_row = conn.execute(f"SELECT COUNT(*) AS cnt FROM {tbl}").fetchone()
            cleared_counts[tbl] = int(cnt_row["cnt"]) if cnt_row else 0
            conn.execute(f"DELETE FROM {tbl}")

        if req.clear_fx_cache:
            fx_row = conn.execute("SELECT COUNT(*) AS cnt FROM fx_rates_cache").fetchone()
            cleared_counts["fx_rates_cache"] = int(fx_row["cnt"]) if fx_row else 0
            conn.execute("DELETE FROM fx_rates_cache")

        if target_dir.exists() and target_dir.is_dir():
            for item in list(target_dir.iterdir()):
                if item.is_file() or item.is_symlink():
                    item.unlink()
                    removed_files += 1
                elif item.is_dir():
                    for sub in item.rglob("*"):
                        if sub.is_file() or sub.is_symlink():
                            removed_files += 1
                    shutil.rmtree(item)

    return FactoryResetResponse(
        status="factory_reset_complete",
        cleared_tables=cleared_counts,
        removed_upload_files=removed_files,
        fx_cache_cleared=req.clear_fx_cache,
        reset_at=utcnow_iso(),
    )
