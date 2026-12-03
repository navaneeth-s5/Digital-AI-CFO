"""Organization (client profile) onboarding and listing routes."""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, status

from db import get_db
from models import (
    ActorRole,
    ClientCreateRequest,
    ClientProfileRecord,
    ClientUpdateRequest,
)
from services.governance_service import ActorContext, require_roles
from services.reconciliation_service import create_client, list_clients, update_client

router = APIRouter(prefix="/api/clients", tags=["clients-onboarding"])


@router.get("", response_model=list[ClientProfileRecord])
def get_clients(
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR, ActorRole.BANK_RM),
            action="CLIENTS_LIST",
            resource_type="rm_client",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[ClientProfileRecord]:
    """Return registered organizations from rm_clients (returns [] when unconfigured)."""
    return list_clients(conn, actor)


@router.post("", response_model=ClientProfileRecord, status_code=status.HTTP_201_CREATED)
def post_client(
    req: ClientCreateRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="ORG_CREATE",
            resource_type="rm_client",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> ClientProfileRecord:
    """Onboard a real organization and optionally create its initial bank account atomically."""
    return create_client(conn, req, actor)


@router.patch("/{client_id}", response_model=ClientProfileRecord)
def patch_client(
    client_id: str,
    req: ClientUpdateRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="ORG_UPDATE",
            resource_type="rm_client",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> ClientProfileRecord:
    """Update organization profile fields in rm_clients."""
    return update_client(conn, client_id, req, actor)
