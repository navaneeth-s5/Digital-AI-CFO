"""Atomic statement batch commit, manual transactions, account balances, and invoice reconciliation."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from typing import Any, Optional

from config import DEFAULT_RM_ID, DEFAULT_RM_NAME
from db import tx
from models import (
    AccountCreateRequest,
    AccountRecord,
    AccountType,
    AccountUpdateRequest,
    ActorRole,
    AgentType,
    AuditOutcome,
    AutoReconcileMatch,
    AutoReconcileResponse,
    BatchStatus,
    ClientCreateRequest,
    ClientProfileRecord,
    ClientUpdateRequest,
    InitialAccountRequest,
    InvoiceRecord,
    InvoiceReconcileRequest,
    InvoiceReconcileResponse,
    ManualTransactionBulkRequest,
    ManualTransactionBulkResponse,
    ReconciliationStatus,
    RelationshipTier,
    RiskBand,
    StatementCommitRequest,
    StatementCommitResponse,
    SupportedCurrency,
    TransactionDirection,
    TransactionRecord,
    TransactionsListResponse,
)
from services.fx_service import get_rate_to_inr
from services.governance_service import ActorContext, ApiError, log_agent_run, log_audit, new_id, utcnow_iso
from services.statement_parser import compute_dedup_fingerprint


def row_to_account(row: sqlite3.Row, fx_to_inr: float) -> AccountRecord:
    """Convert accounts DB row to AccountRecord DTO with balance_inr."""
    bal = float(row["current_balance"])
    return AccountRecord(
        id=row["id"],
        client_id=row["client_id"],
        bank_name=row["bank_name"],
        account_number_masked=row["account_number_masked"],
        account_type=AccountType(row["account_type"]),
        currency=SupportedCurrency(row["currency"]),
        current_balance=round(bal, 2),
        balance_inr=round(bal * fx_to_inr, 2),
        od_limit=round(float(row["od_limit"] or 0.0), 2),
        ifsc_or_swift=row["ifsc_or_swift"],
        is_primary=bool(row["is_primary"]),
        last_synced_at=row["last_synced_at"],
        created_at=row["created_at"],
    )


def list_accounts(conn: sqlite3.Connection, client_id: str) -> list[AccountRecord]:
    """List all bank/FX accounts for a client with INR valuations."""
    rows = conn.execute(
        """
        SELECT * FROM accounts
        WHERE client_id = ?
        ORDER BY is_primary DESC, created_at ASC
        """,
        (client_id,),
    ).fetchall()
    return [row_to_account(r, get_rate_to_inr(conn, r["currency"])) for r in rows]


def _insert_account_in_tx(
    conn: sqlite3.Connection,
    *,
    client_id: str,
    account_req: InitialAccountRequest,
    now_iso: str,
    request_id: str,
) -> str:
    """Validate and insert an account row inside an active transaction, returning its id."""
    bank_name = account_req.bank_name.strip()
    acct_num = account_req.account_number_masked.strip()
    if not bank_name or not acct_num:
        raise ApiError(
            status_code=400,
            code="VALIDATION_ERROR",
            message="bank_name and account_number_masked must be non-empty.",
            request_id=request_id,
        )

    if account_req.is_primary:
        conn.execute("UPDATE accounts SET is_primary = 0 WHERE client_id = ?", (client_id,))

    acc_id = new_id("acc")
    ifsc_or_swift = account_req.ifsc_or_swift.strip() if account_req.ifsc_or_swift and account_req.ifsc_or_swift.strip() else None
    conn.execute(
        """
        INSERT INTO accounts (
            id, client_id, bank_name, account_number_masked, account_type,
            currency, current_balance, od_limit, ifsc_or_swift, is_primary,
            last_synced_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            acc_id,
            client_id,
            bank_name,
            acct_num,
            account_req.account_type.value,
            account_req.currency.value,
            round(float(account_req.current_balance), 2),
            round(float(account_req.od_limit), 2),
            ifsc_or_swift,
            1 if account_req.is_primary else 0,
            now_iso,
            now_iso,
        ),
    )
    return acc_id


def _row_to_client_profile(
    conn: sqlite3.Connection,
    row: sqlite3.Row,
    *,
    include_accounts: bool = True,
) -> ClientProfileRecord:
    accounts = list_accounts(conn, row["client_id"]) if include_accounts else []
    return ClientProfileRecord(
        client_id=row["client_id"],
        business_name=row["business_name"],
        industry=row["industry"],
        gstin=row["gstin"],
        annual_turnover_inr=float(row["annual_turnover_inr"]),
        primary_rm_id=row["primary_rm_id"],
        primary_rm_name=row["primary_rm_name"],
        relationship_tier=RelationshipTier(row["relationship_tier"]),
        base_currency=SupportedCurrency(row["base_currency"]),
        fiscal_year_start=row["fiscal_year_start"] or "04-01",
        pan=row["pan"],
        period_lock_date=row["period_lock_date"],
        health_score=int(row["health_score"]),
        risk_band=RiskBand(row["risk_band"]),
        primary_bank_share_pct=float(row["primary_bank_share_pct"]),
        last_activity_at=row["last_activity_at"],
        created_at=row["created_at"],
        accounts=accounts,
    )


def list_clients(conn: sqlite3.Connection, actor: ActorContext) -> list[ClientProfileRecord]:
    """List organizations scoped to the authenticated user (or consented clients for BANK_RM)."""
    if actor.actor_role in (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE):
        rows = conn.execute(
            "SELECT * FROM rm_clients WHERE owner_user_id = ? ORDER BY created_at DESC, rowid DESC",
            (actor.actor_id,),
        ).fetchall()
    elif actor.actor_role == ActorRole.BANK_RM:
        rows = conn.execute(
            """
            SELECT DISTINCT c.* FROM rm_clients c
            INNER JOIN consents co ON co.client_id = c.client_id
            WHERE co.grantee_role = 'BANK_RM' AND co.status = 'ACTIVE'
            ORDER BY c.created_at DESC, c.rowid DESC
            """
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM rm_clients ORDER BY created_at DESC, rowid DESC"
        ).fetchall()
    include_accts = actor.actor_role != ActorRole.BANK_RM
    return [_row_to_client_profile(conn, r, include_accounts=include_accts) for r in rows]


def create_client(
    conn: sqlite3.Connection,
    req: ClientCreateRequest,
    actor: ActorContext,
) -> ClientProfileRecord:
    """Create a real organization in rm_clients and optionally an initial bank account atomically."""
    biz_name = req.business_name.strip()
    industry = req.industry.strip()
    if not biz_name or not industry:
        raise ApiError(
            status_code=400,
            code="VALIDATION_ERROR",
            message="business_name and industry must be non-empty.",
            request_id=actor.request_id,
        )

    cid = req.client_id.strip() if req.client_id and req.client_id.strip() else new_id("org")
    existing = conn.execute("SELECT client_id FROM rm_clients WHERE client_id = ?", (cid,)).fetchone()
    if existing:
        raise ApiError(
            status_code=409,
            code="CLIENT_ALREADY_EXISTS",
            message=f"Organization '{cid}' already exists.",
            request_id=actor.request_id,
        )

    gstin = req.gstin.strip().upper() if req.gstin and req.gstin.strip() else None
    if gstin is not None and (len(gstin) != 15 or not gstin.isalnum()):
        raise ApiError(
            status_code=400,
            code="VALIDATION_ERROR",
            message="gstin must be exactly 15 alphanumeric characters.",
            request_id=actor.request_id,
        )
    pan = req.pan.strip().upper() if req.pan and req.pan.strip() else None
    fiscal_year_start = (req.fiscal_year_start or "04-01").strip() or "04-01"
    period_lock_date = req.period_lock_date.strip() if req.period_lock_date and req.period_lock_date.strip() else None
    rm_id = req.primary_rm_id.strip() if req.primary_rm_id and req.primary_rm_id.strip() else DEFAULT_RM_ID
    rm_name = req.primary_rm_name.strip() if req.primary_rm_name and req.primary_rm_name.strip() else DEFAULT_RM_NAME
    now_iso = utcnow_iso()
    created_account_id: Optional[str] = None

    with tx(conn):
        conn.execute(
            """
            INSERT INTO rm_clients (
                client_id, owner_user_id, business_name, industry, gstin, annual_turnover_inr,
                primary_rm_id, primary_rm_name, relationship_tier, base_currency,
                fiscal_year_start, pan, period_lock_date,
                health_score, risk_band, primary_bank_share_pct, last_activity_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 75, 'LOW', ?, ?, ?)
            """,
            (
                cid,
                actor.actor_id,
                biz_name,
                industry,
                gstin,
                round(float(req.annual_turnover_inr), 2),
                rm_id,
                rm_name,
                req.relationship_tier.value,
                req.base_currency.value,
                fiscal_year_start,
                pan,
                period_lock_date,
                round(float(req.primary_bank_share_pct), 2),
                now_iso,
                now_iso,
            ),
        )
        if req.initial_account is not None:
            created_account_id = _insert_account_in_tx(
                conn,
                client_id=cid,
                account_req=req.initial_account,
                now_iso=now_iso,
                request_id=actor.request_id,
            )
            log_audit(
                conn,
                client_id=cid,
                actor_id=actor.actor_id,
                actor_role=actor.actor_role,
                action="ACCOUNT_CREATE",
                resource_type="account",
                resource_id=created_account_id,
                outcome=AuditOutcome.SUCCESS,
                metadata={
                    "bank_name": req.initial_account.bank_name.strip(),
                    "currency": req.initial_account.currency.value,
                    "via": "onboarding",
                },
            )
        log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="ORG_CREATE",
            resource_type="rm_client",
            resource_id=cid,
            outcome=AuditOutcome.SUCCESS,
            metadata={
                "business_name": biz_name,
                "industry": industry,
                "initial_account_id": created_account_id,
            },
        )

    row = conn.execute("SELECT * FROM rm_clients WHERE client_id = ?", (cid,)).fetchone()
    return _row_to_client_profile(conn, row, include_accounts=True)


def update_client(
    conn: sqlite3.Connection,
    client_id: str,
    req: ClientUpdateRequest,
    actor: ActorContext,
) -> ClientProfileRecord:
    """Update organization profile fields in rm_clients and log ORG_UPDATE to audit_logs."""
    if actor.actor_role == ActorRole.MSME_OWNER:
        existing = conn.execute(
            "SELECT * FROM rm_clients WHERE client_id = ? AND owner_user_id = ?",
            (client_id, actor.actor_id),
        ).fetchone()
    else:
        existing = conn.execute(
            "SELECT * FROM rm_clients WHERE client_id = ?",
            (client_id,),
        ).fetchone()

    if not existing:
        raise ApiError(
            status_code=404,
            code="CLIENT_NOT_FOUND",
            message=f"Organization '{client_id}' not found.",
            request_id=actor.request_id,
        )

    updates: dict[str, Any] = {}
    if req.business_name is not None:
        biz = req.business_name.strip()
        if not biz:
            raise ApiError(
                status_code=400,
                code="VALIDATION_ERROR",
                message="business_name must be non-empty.",
                request_id=actor.request_id,
            )
        updates["business_name"] = biz
    if req.industry is not None:
        ind = req.industry.strip()
        if not ind:
            raise ApiError(
                status_code=400,
                code="VALIDATION_ERROR",
                message="industry must be non-empty.",
                request_id=actor.request_id,
            )
        updates["industry"] = ind
    if req.gstin is not None:
        gstin = req.gstin.strip().upper() if req.gstin.strip() else None
        if gstin is not None and (len(gstin) != 15 or not gstin.isalnum()):
            raise ApiError(
                status_code=400,
                code="VALIDATION_ERROR",
                message="gstin must be exactly 15 alphanumeric characters.",
                request_id=actor.request_id,
            )
        updates["gstin"] = gstin
    if req.pan is not None:
        updates["pan"] = req.pan.strip().upper() if req.pan.strip() else None
    if req.fiscal_year_start is not None:
        updates["fiscal_year_start"] = req.fiscal_year_start.strip() or "04-01"
    if req.base_currency is not None:
        updates["base_currency"] = req.base_currency.value
    if req.annual_turnover_inr is not None:
        updates["annual_turnover_inr"] = round(float(req.annual_turnover_inr), 2)

    if updates:
        updates["last_activity_at"] = utcnow_iso()
        set_clause = ", ".join(f"{col} = ?" for col in updates)
        params = list(updates.values()) + [client_id]
        with tx(conn):
            conn.execute(f"UPDATE rm_clients SET {set_clause} WHERE client_id = ?", params)
            log_audit(
                conn,
                client_id=client_id,
                actor_id=actor.actor_id,
                actor_role=actor.actor_role,
                action="ORG_UPDATE",
                resource_type="rm_client",
                resource_id=client_id,
                outcome=AuditOutcome.SUCCESS,
                metadata={"updated_fields": sorted(k for k in updates if k != "last_activity_at")},
            )

    row = conn.execute("SELECT * FROM rm_clients WHERE client_id = ?", (client_id,)).fetchone()
    return _row_to_client_profile(conn, row, include_accounts=True)


def create_account(
    conn: sqlite3.Connection,
    req: AccountCreateRequest,
    actor: ActorContext,
) -> AccountRecord:
    """Create a real bank or FX account for an existing organization and audit log ACCOUNT_CREATE."""
    cid = (req.client_id or actor.client_id).strip()
    if not cid:
        raise ApiError(
            status_code=400,
            code="CLIENT_REQUIRED",
            message="client_id is required to create an account. Create an organization first via POST /api/clients.",
            request_id=actor.request_id,
        )
    client_row = conn.execute("SELECT client_id FROM rm_clients WHERE client_id = ?", (cid,)).fetchone()
    if not client_row:
        raise ApiError(
            status_code=404,
            code="CLIENT_NOT_FOUND",
            message=f"Client '{cid}' not found.",
            request_id=actor.request_id,
        )

    now_iso = utcnow_iso()
    with tx(conn):
        acc_id = _insert_account_in_tx(
            conn,
            client_id=cid,
            account_req=req,
            now_iso=now_iso,
            request_id=actor.request_id,
        )
        conn.execute(
            "UPDATE rm_clients SET last_activity_at = ? WHERE client_id = ?",
            (now_iso, cid),
        )
        log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="ACCOUNT_CREATE",
            resource_type="account",
            resource_id=acc_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={
                "bank_name": req.bank_name.strip(),
                "account_type": req.account_type.value,
                "currency": req.currency.value,
                "current_balance": round(float(req.current_balance), 2),
            },
        )

    row = conn.execute("SELECT * FROM accounts WHERE id = ?", (acc_id,)).fetchone()
    return row_to_account(row, get_rate_to_inr(conn, row["currency"]))


def update_account(
    conn: sqlite3.Connection,
    account_id: str,
    req: AccountUpdateRequest,
    actor: ActorContext,
) -> AccountRecord:
    """Update a bank or FX account row and log ACCOUNT_UPDATE to audit_logs."""
    existing = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    if not existing:
        raise ApiError(
            status_code=404,
            code="ACCOUNT_NOT_FOUND",
            message=f"Account '{account_id}' not found.",
            request_id=actor.request_id,
        )

    updates: dict[str, Any] = {}
    if req.bank_name is not None:
        bank_name = req.bank_name.strip()
        if not bank_name:
            raise ApiError(
                status_code=400,
                code="VALIDATION_ERROR",
                message="bank_name must be non-empty.",
                request_id=actor.request_id,
            )
        updates["bank_name"] = bank_name
    if req.account_number_masked is not None:
        acct_num = req.account_number_masked.strip()
        if not acct_num:
            raise ApiError(
                status_code=400,
                code="VALIDATION_ERROR",
                message="account_number_masked must be non-empty.",
                request_id=actor.request_id,
            )
        updates["account_number_masked"] = acct_num
    if req.account_type is not None:
        updates["account_type"] = req.account_type.value
    if req.current_balance is not None:
        updates["current_balance"] = round(float(req.current_balance), 2)
    if req.od_limit is not None:
        updates["od_limit"] = round(float(req.od_limit), 2)
    if req.ifsc_or_swift is not None:
        updates["ifsc_or_swift"] = req.ifsc_or_swift.strip() or None
    if req.is_primary is not None:
        updates["is_primary"] = 1 if req.is_primary else 0

    if updates:
        updates["last_synced_at"] = utcnow_iso()
        set_clause = ", ".join(f"{col} = ?" for col in updates)
        params = list(updates.values()) + [account_id]
        with tx(conn):
            conn.execute(f"UPDATE accounts SET {set_clause} WHERE id = ?", params)
            log_audit(
                conn,
                client_id=existing["client_id"],
                actor_id=actor.actor_id,
                actor_role=actor.actor_role,
                action="ACCOUNT_UPDATE",
                resource_type="account",
                resource_id=account_id,
                outcome=AuditOutcome.SUCCESS,
                metadata={"updated_fields": sorted(k for k in updates if k != "last_synced_at")},
            )

    row = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    return row_to_account(row, get_rate_to_inr(conn, row["currency"]))


def delete_account(
    conn: sqlite3.Connection,
    account_id: str,
    actor: ActorContext,
    *,
    client_id: Optional[str] = None,
) -> dict[str, Any]:
    """Delete a bank/FX account (MSME_OWNER only) and write ACCOUNT_DELETE to audit_logs."""
    cid_filter = (client_id if client_id is not None else actor.client_id).strip()
    if cid_filter:
        row = conn.execute(
            "SELECT * FROM accounts WHERE id = ? AND client_id = ?",
            (account_id, cid_filter),
        ).fetchone()
    else:
        row = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()

    if not row:
        raise ApiError(
            status_code=404,
            code="ACCOUNT_NOT_FOUND",
            message=f"Account '{account_id}' not found.",
            request_id=actor.request_id,
        )

    target_cid = row["client_id"]
    with tx(conn):
        conn.execute("DELETE FROM accounts WHERE id = ?", (account_id,))
        audit_id = log_audit(
            conn,
            client_id=target_cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="ACCOUNT_DELETE",
            resource_type="account",
            resource_id=account_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={
                "bank_name": row["bank_name"],
                "account_number_masked": row["account_number_masked"],
            },
        )

    return {
        "deleted": True,
        "account_id": account_id,
        "client_id": target_cid,
        "audit_log_id": audit_id,
    }


def row_to_transaction(row: sqlite3.Row) -> TransactionRecord:
    """Convert bank_transactions DB row to TransactionRecord DTO."""
    return TransactionRecord(
        id=row["id"],
        client_id=row["client_id"],
        account_id=row["account_id"],
        batch_id=row["batch_id"],
        source_type=row["source_type"],
        source_row_index=row["source_row_index"],
        is_user_added=bool(row["is_user_added"]),
        txn_date=row["txn_date"],
        value_date=row["value_date"],
        description=row["description"],
        counterparty=row["counterparty"],
        reference_no=row["reference_no"],
        direction=TransactionDirection(row["direction"]),
        amount=float(row["amount"]),
        currency=SupportedCurrency(row["currency"]),
        fx_rate_to_inr=float(row["fx_rate_to_inr"]),
        amount_inr=float(row["amount_inr"]),
        running_balance=float(row["running_balance"]) if row["running_balance"] is not None else None,
        category=row["category"],
        sub_category=row["sub_category"],
        reconciliation_status=ReconciliationStatus(row["reconciliation_status"]),
        matched_invoice_id=row["matched_invoice_id"],
        dedup_fingerprint=row["dedup_fingerprint"],
        is_potential_duplicate=bool(row["is_potential_duplicate"]),
        raw_extra_columns=json.loads(row["raw_extra_columns_json"] or "{}"),
        custom_tags=json.loads(row["custom_tags_json"] or "[]"),
        custom_metadata=json.loads(row["custom_metadata_json"] or "{}"),
        notes=row["notes"],
        created_at=row["created_at"],
    )


def list_transactions(
    conn: sqlite3.Connection,
    *,
    client_id: str,
    account_id: Optional[str] = None,
    category: Optional[str] = None,
    direction: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
) -> TransactionsListResponse:
    """Query paginated bank_transactions with optional filters."""
    where_clauses = ["client_id = ?"]
    params: list[Any] = [client_id]
    if account_id:
        where_clauses.append("account_id = ?")
        params.append(account_id)
    if category:
        where_clauses.append("category = ?")
        params.append(category)
    if direction:
        where_clauses.append("direction = ?")
        params.append(direction)
    if search:
        where_clauses.append(
            "(LOWER(description) LIKE ? OR LOWER(COALESCE(counterparty, '')) LIKE ? OR LOWER(COALESCE(reference_no, '')) LIKE ?)"
        )
        like = f"%{search.strip().lower()}%"
        params.extend([like, like, like])

    where_sql = " AND ".join(where_clauses)
    total_row = conn.execute(f"SELECT COUNT(*) AS cnt FROM bank_transactions WHERE {where_sql}", params).fetchone()
    total = int(total_row["cnt"]) if total_row else 0

    rows = conn.execute(
        f"""
        SELECT * FROM bank_transactions
        WHERE {where_sql}
        ORDER BY txn_date DESC, created_at DESC, rowid DESC
        LIMIT ? OFFSET ?
        """,
        [*params, max(1, min(limit, 500)), max(0, offset)],
    ).fetchall()

    return TransactionsListResponse(
        total=total,
        transactions=[row_to_transaction(r) for r in rows],
    )


def _apply_invoice_match_in_tx(
    conn: sqlite3.Connection,
    *,
    client_id: str,
    txn_id: str,
    invoice_id: str,
    matched_amount_in_txn_ccy: float,
    txn_amount_inr: float,
    txn_currency: str,
    now_iso: str,
) -> Optional[str]:
    """Update invoice paid_amount & status and link bank_transaction inside an active tx."""
    inv = conn.execute(
        "SELECT * FROM invoices WHERE id = ? AND client_id = ?",
        (invoice_id, client_id),
    ).fetchone()
    if not inv:
        return None

    inv_ccy = inv["currency"]
    if inv_ccy == txn_currency:
        credit_amt = matched_amount_in_txn_ccy
    else:
        inv_fx = float(inv["fx_rate_to_inr"]) or get_rate_to_inr(conn, inv_ccy)
        credit_amt = txn_amount_inr / inv_fx

    gross = float(inv["gross_amount"])
    new_paid = min(gross, round(float(inv["paid_amount"]) + abs(credit_amt), 2))
    if inv["doc_type"] == "CREDIT_NOTE":
        new_status = "APPLIED_CREDIT"
    elif new_paid >= gross - 0.05:
        new_status = "PAID"
        new_paid = gross
    elif new_paid > 0:
        new_status = "PARTIALLY_PAID"
    else:
        new_status = inv["status"]

    conn.execute(
        """
        UPDATE invoices
        SET paid_amount = ?, status = ?, reconciled_txn_id = ?, updated_at = ?
        WHERE id = ?
        """,
        (new_paid, new_status, txn_id, now_iso, invoice_id),
    )
    conn.execute(
        """
        UPDATE bank_transactions
        SET reconciliation_status = 'MATCHED', matched_invoice_id = ?
        WHERE id = ?
        """,
        (invoice_id, txn_id),
    )
    return str(inv["invoice_number"])


def _run_auto_reconcile_in_tx(
    conn: sqlite3.Connection,
    client_id: str,
    now_iso: str,
    *,
    only_txn_ids: Optional[set[str]] = None,
) -> list[AutoReconcileMatch]:
    """Deterministically + fuzzily match UNMATCHED/SUGGESTED transactions to open invoices."""
    txns = conn.execute(
        """
        SELECT * FROM bank_transactions
        WHERE client_id = ? AND reconciliation_status IN ('UNMATCHED', 'SUGGESTED')
        ORDER BY txn_date DESC
        """,
        (client_id,),
    ).fetchall()
    open_invoices = conn.execute(
        """
        SELECT * FROM invoices
        WHERE client_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')
        ORDER BY issue_date ASC
        """,
        (client_id,),
    ).fetchall()

    available_inv = {r["id"]: dict(r) for r in open_invoices}
    matches: list[AutoReconcileMatch] = []

    for t in txns:
        if only_txn_ids is not None and t["id"] not in only_txn_ids:
            continue
        # Honor pre-assigned suggestion first if invoice is still open
        pre_inv = t["matched_invoice_id"]
        if pre_inv and pre_inv in available_inv:
            inv = available_inv.pop(pre_inv)
            _apply_invoice_match_in_tx(
                conn,
                client_id=client_id,
                txn_id=t["id"],
                invoice_id=inv["id"],
                matched_amount_in_txn_ccy=float(t["amount"]),
                txn_amount_inr=float(t["amount_inr"]),
                txn_currency=t["currency"],
                now_iso=now_iso,
            )
            matches.append(
                AutoReconcileMatch(
                    transaction_id=t["id"],
                    invoice_id=inv["id"],
                    invoice_number=inv["invoice_number"],
                    confidence=0.95,
                    match_reason="Pre-matched staged invoice reference",
                )
            )
            continue

        expected_dir = "RECEIVABLE" if t["direction"] == "credit" else "PAYABLE"
        haystack = f"{t['description']} {t['reference_no'] or ''} {t['counterparty'] or ''}".upper()
        best_candidate: Optional[tuple[str, float, str]] = None

        for inv_id, inv in available_inv.items():
            if inv["direction"] != expected_dir:
                continue
            inv_num = str(inv["invoice_number"] or "").strip()
            po_num = str(inv["po_number"] or "").strip()
            remaining = max(0.0, float(inv["gross_amount"]) - float(inv["paid_amount"]))
            if remaining <= 0:
                continue

            if inv_num and len(inv_num) >= 4 and inv_num.upper() in haystack:
                best_candidate = (inv_id, 0.98, f"Exact invoice number match ({inv_num})")
                break
            if po_num and len(po_num) >= 4 and po_num.upper() in haystack:
                best_candidate = (inv_id, 0.91, f"PO reference match ({po_num})")
                continue

            same_ccy_diff = (
                abs(float(t["amount"]) - remaining) / max(remaining, 1e-6)
                if inv["currency"] == t["currency"]
                else 1.0
            )
            inv_rem_inr = abs(float(inv["signed_amount_inr"])) * (remaining / max(float(inv["gross_amount"]), 1e-6))
            inr_diff = abs(float(t["amount_inr"]) - inv_rem_inr) / max(inv_rem_inr, 1e-6)

            cp_tokens = [tok for tok in re.split(r"[^A-Z0-9]+", str(inv["counterparty_name"]).upper()) if len(tok) >= 3]
            token_hits = sum(1 for tok in cp_tokens if tok in haystack)

            if same_ccy_diff <= 0.01 and token_hits > 0:
                cand = (inv_id, 0.90, "Exact currency amount + counterparty match")
            elif inr_diff <= 0.03 and token_hits > 0:
                cand = (inv_id, 0.84, "FX-tolerance (<=3%) INR amount + counterparty match")
            elif same_ccy_diff <= 0.005:
                cand = (inv_id, 0.80, "Exact amount match")
            else:
                continue

            if best_candidate is None or cand[1] > best_candidate[1]:
                best_candidate = cand

        if best_candidate:
            inv_id, conf, reason = best_candidate
            inv = available_inv.pop(inv_id)
            _apply_invoice_match_in_tx(
                conn,
                client_id=client_id,
                txn_id=t["id"],
                invoice_id=inv["id"],
                matched_amount_in_txn_ccy=float(t["amount"]),
                txn_amount_inr=float(t["amount_inr"]),
                txn_currency=t["currency"],
                now_iso=now_iso,
            )
            matches.append(
                AutoReconcileMatch(
                    transaction_id=t["id"],
                    invoice_id=inv["id"],
                    invoice_number=inv["invoice_number"],
                    confidence=conf,
                    match_reason=reason,
                )
            )

    return matches


def _enforce_period_lock(
    conn: sqlite3.Connection,
    client_id: str,
    txn_dates: list[str],
    actor: ActorContext,
    resource_type: str,
    resource_id: str,
) -> None:
    """Block writes on or before the client's period_lock_date and log DENIED in audit_logs."""
    row = conn.execute(
        "SELECT period_lock_date FROM rm_clients WHERE client_id = ?",
        (client_id,),
    ).fetchone()
    lock_date = row["period_lock_date"] if row and row["period_lock_date"] else None
    if not lock_date:
        return
    for d in txn_dates:
        if d and d <= lock_date:
            log_audit(
                conn,
                client_id=client_id,
                actor_id=actor.actor_id,
                actor_role=actor.actor_role,
                action="PERIOD_LOCK_VIOLATION",
                resource_type=resource_type,
                resource_id=resource_id,
                outcome=AuditOutcome.DENIED,
                metadata={"period_lock_date": lock_date, "blocked_date": d},
            )
            raise ApiError(
                status_code=403,
                code="PERIOD_LOCKED",
                message=f"Transaction date '{d}' is on or before period lock date '{lock_date}'.",
                request_id=actor.request_id,
            )


def commit_statement_batch(
    conn: sqlite3.Connection,
    req: StatementCommitRequest,
    actor: ActorContext,
) -> StatementCommitResponse:
    """Atomically commit staged & user-added rows to bank_transactions, update balance, and reconcile."""
    t0 = time.perf_counter()
    cid = (req.client_id or actor.client_id).strip()
    batch = conn.execute(
        "SELECT * FROM bank_statements_batches WHERE id = ? AND client_id = ?",
        (req.batch_id, cid),
    ).fetchone()
    is_client_manual_batch = (
        not batch
        and req.batch_id.startswith("manual_batch_")
        and len(req.rows) > 0
        and all(r.is_user_added for r in req.rows)
    )
    if not batch and not is_client_manual_batch:
        raise ApiError(
            status_code=404,
            code="BATCH_NOT_FOUND",
            message=f"Statement batch '{req.batch_id}' not found for client '{cid}'.",
            request_id=actor.request_id,
        )
    if batch and batch["status"] == BatchStatus.COMMITTED.value:
        raise ApiError(
            status_code=409,
            code="BATCH_ALREADY_COMMITTED",
            message=f"Statement batch '{req.batch_id}' has already been committed.",
            request_id=actor.request_id,
        )
    if batch and batch["status"] == BatchStatus.DISCARDED.value:
        raise ApiError(
            status_code=409,
            code="BATCH_DISCARDED",
            message=f"Statement batch '{req.batch_id}' was discarded and cannot be committed.",
            request_id=actor.request_id,
        )
    _enforce_period_lock(
        conn,
        cid,
        [r.txn_date for r in req.rows if r.selected],
        actor,
        resource_type="bank_statements_batch",
        resource_id=req.batch_id,
    )

    acct = conn.execute(
        "SELECT * FROM accounts WHERE id = ? AND client_id = ?",
        (req.account_id, cid),
    ).fetchone()
    if not acct:
        raise ApiError(
            status_code=404,
            code="ACCOUNT_NOT_FOUND",
            message=f"Account '{req.account_id}' not found for client '{cid}'.",
            request_id=actor.request_id,
        )

    included_rows = [r for r in req.rows if r.selected]
    acct_fx = get_rate_to_inr(conn, acct["currency"])
    now_iso = utcnow_iso()

    committed_ids: list[str] = []
    user_added_count = 0
    duplicates_included = 0
    net_delta_acct_ccy = 0.0
    reconciled_count = 0

    with tx(conn):
        if is_client_manual_batch:
            conn.execute(
                """
                INSERT INTO bank_statements_batches (
                    id, client_id, account_id, filename, file_format, status,
                    detected_columns_json, total_rows_parsed, potential_duplicates_count,
                    committed_rows_count, staged_payload_json, warnings_json,
                    uploaded_by, created_at, committed_at
                ) VALUES (?, ?, ?, 'manual_staging_session.csv', 'CSV', 'STAGED', ?, ?, 0, 0, '[]', '[]', ?, ?, NULL)
                """,
                (
                    req.batch_id,
                    cid,
                    req.account_id,
                    json.dumps(["Txn Date", "Description", "Direction", "Amount", "Currency"]),
                    len(req.rows),
                    actor.actor_id,
                    now_iso,
                ),
            )
        for r in included_rows:
            txn_id = new_id("txn")
            committed_ids.append(txn_id)
            if r.is_user_added:
                user_added_count += 1
            if r.is_potential_duplicate:
                duplicates_included += 1

            fx_rate = r.fx_rate_to_inr if r.fx_rate_to_inr > 0 else get_rate_to_inr(conn, r.currency.value)
            amt_inr = round(float(r.amount) * fx_rate, 2)
            signed_acct_delta = (
                float(r.amount) if r.currency.value == acct["currency"] else (amt_inr / acct_fx)
            )
            if r.direction == TransactionDirection.debit:
                signed_acct_delta = -signed_acct_delta
            net_delta_acct_ccy += signed_acct_delta

            fp = compute_dedup_fingerprint(
                cid,
                req.account_id,
                r.txn_date,
                float(r.amount),
                r.direction.value,
                r.description,
            )
            source_type = "MANUAL_ENTRY" if r.is_user_added else "STATEMENT_IMPORT"
            recon_status = "MATCHED" if r.matched_invoice_id else "UNMATCHED"

            conn.execute(
                """
                INSERT INTO bank_transactions (
                    id, client_id, account_id, batch_id, source_type, source_row_index,
                    is_user_added, txn_date, value_date, description, counterparty, reference_no,
                    direction, amount, currency, fx_rate_to_inr, amount_inr, running_balance,
                    category, sub_category, reconciliation_status, matched_invoice_id,
                    dedup_fingerprint, is_potential_duplicate, raw_extra_columns_json,
                    custom_tags_json, custom_metadata_json, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
                """,
                (
                    txn_id,
                    cid,
                    req.account_id,
                    req.batch_id,
                    source_type,
                    r.source_row_index,
                    1 if r.is_user_added else 0,
                    r.txn_date,
                    r.value_date,
                    r.description,
                    r.counterparty,
                    r.reference_no,
                    r.direction.value,
                    round(float(r.amount), 2),
                    r.currency.value,
                    round(fx_rate, 4),
                    amt_inr,
                    r.running_balance,
                    r.category,
                    recon_status,
                    r.matched_invoice_id,
                    fp,
                    1 if r.is_potential_duplicate else 0,
                    json.dumps(r.raw_extra_columns, default=str),
                    json.dumps(r.custom_tags, default=str),
                    json.dumps(r.custom_metadata, default=str),
                    now_iso,
                ),
            )

            if r.matched_invoice_id:
                matched_inv = _apply_invoice_match_in_tx(
                    conn,
                    client_id=cid,
                    txn_id=txn_id,
                    invoice_id=r.matched_invoice_id,
                    matched_amount_in_txn_ccy=float(r.amount),
                    txn_amount_inr=amt_inr,
                    txn_currency=r.currency.value,
                    now_iso=now_iso,
                )
                if matched_inv:
                    reconciled_count += 1

        if req.apply_auto_reconcile and committed_ids:
            auto_matches = _run_auto_reconcile_in_tx(
                conn,
                cid,
                now_iso,
                only_txn_ids=set(committed_ids),
            )
            reconciled_count += len(auto_matches)

        prior_balance = float(acct["current_balance"])
        new_balance = round(prior_balance + net_delta_acct_ccy, 2)
        conn.execute(
            "UPDATE accounts SET current_balance = ?, last_synced_at = ? WHERE id = ?",
            (new_balance, now_iso, req.account_id),
        )
        conn.execute(
            """
            UPDATE bank_statements_batches
            SET status = 'COMMITTED', committed_rows_count = ?, committed_at = ?
            WHERE id = ?
            """,
            (len(committed_ids), now_iso, req.batch_id),
        )

        latency_ms = int((time.perf_counter() - t0) * 1000)
        agent_run_id = log_agent_run(
            conn,
            client_id=cid,
            agent_type=AgentType.STATEMENT_INGESTION,
            model_name="UniversalStatementParser+Reconciler",
            model_version="v1.0",
            input_summary={
                "batch_id": req.batch_id,
                "account_id": req.account_id,
                "total_submitted": len(req.rows),
                "selected_count": len(included_rows),
            },
            output_summary={
                "committed_count": len(committed_ids),
                "user_added_count": user_added_count,
                "duplicates_included": duplicates_included,
                "reconciled_invoices_count": reconciled_count,
                "net_account_delta": round(net_delta_acct_ccy, 2),
            },
            confidence_score=0.98,
            explanation=(
                f"Committed {len(committed_ids)} rows ({user_added_count} user-added, "
                f"{duplicates_included} flagged duplicates preserved) and reconciled {reconciled_count} invoice(s)."
            ),
            latency_ms=latency_ms,
        )
        audit_id = log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="STATEMENT_COMMIT",
            resource_type="bank_statement_batch",
            resource_id=req.batch_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={
                "committed_count": len(committed_ids),
                "account_id": req.account_id,
                "updated_account_balance": new_balance,
            },
        )

    return StatementCommitResponse(
        batch_id=req.batch_id,
        status=BatchStatus.COMMITTED,
        committed_count=len(committed_ids),
        user_added_count=user_added_count,
        duplicates_included_count=duplicates_included,
        net_account_delta=round(net_delta_acct_ccy, 2),
        updated_account_balance=new_balance,
        reconciled_invoices_count=reconciled_count,
        committed_transaction_ids=committed_ids,
        agent_run_id=agent_run_id,
        audit_log_id=audit_id,
    )


def insert_manual_transactions(
    conn: sqlite3.Connection,
    req: ManualTransactionBulkRequest,
    actor: ActorContext,
) -> ManualTransactionBulkResponse:
    """Insert manual off-statement entries atomically with FX conversion and balance update."""
    cid = (req.client_id or actor.client_id).strip()
    acct = conn.execute(
        "SELECT * FROM accounts WHERE id = ? AND client_id = ?",
        (req.account_id, cid),
    ).fetchone()
    if not acct:
        raise ApiError(
            status_code=404,
            code="ACCOUNT_NOT_FOUND",
            message=f"Account '{req.account_id}' not found for client '{cid}'.",
            request_id=actor.request_id,
        )

    _enforce_period_lock(
        conn,
        cid,
        [e.txn_date for e in req.entries],
        actor,
        resource_type="manual_transactions",
        resource_id=req.account_id,
    )

    acct_fx = get_rate_to_inr(conn, acct["currency"])
    now_iso = utcnow_iso()
    inserted_ids: list[str] = []
    net_delta_acct = 0.0

    with tx(conn):
        for entry in req.entries:
            txn_id = new_id("txn")
            inserted_ids.append(txn_id)
            fx_rate = get_rate_to_inr(conn, entry.currency.value)
            amt_inr = round(float(entry.amount) * fx_rate, 2)
            delta = float(entry.amount) if entry.currency.value == acct["currency"] else (amt_inr / acct_fx)
            if entry.direction == TransactionDirection.debit:
                delta = -delta
            net_delta_acct += delta

            fp = compute_dedup_fingerprint(
                cid,
                req.account_id,
                entry.txn_date,
                float(entry.amount),
                entry.direction.value,
                entry.description,
            )
            recon_status = "MATCHED" if entry.matched_invoice_id else "UNMATCHED"
            conn.execute(
                """
                INSERT INTO bank_transactions (
                    id, client_id, account_id, batch_id, source_type, source_row_index,
                    is_user_added, txn_date, value_date, description, counterparty, reference_no,
                    direction, amount, currency, fx_rate_to_inr, amount_inr, running_balance,
                    category, sub_category, reconciliation_status, matched_invoice_id,
                    dedup_fingerprint, is_potential_duplicate, raw_extra_columns_json,
                    custom_tags_json, custom_metadata_json, notes, created_at
                ) VALUES (?, ?, ?, NULL, 'MANUAL_ENTRY', NULL, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, 0, ?, ?, ?, ?, ?)
                """,
                (
                    txn_id,
                    cid,
                    req.account_id,
                    entry.txn_date,
                    entry.value_date or entry.txn_date,
                    entry.description,
                    entry.counterparty,
                    entry.reference_no,
                    entry.direction.value,
                    round(float(entry.amount), 2),
                    entry.currency.value,
                    round(fx_rate, 4),
                    amt_inr,
                    entry.category,
                    recon_status,
                    entry.matched_invoice_id,
                    fp,
                    json.dumps(entry.raw_extra_columns, default=str),
                    json.dumps(entry.custom_tags, default=str),
                    json.dumps(entry.custom_metadata, default=str),
                    entry.notes,
                    now_iso,
                ),
            )
            if entry.matched_invoice_id:
                _apply_invoice_match_in_tx(
                    conn,
                    client_id=cid,
                    txn_id=txn_id,
                    invoice_id=entry.matched_invoice_id,
                    matched_amount_in_txn_ccy=float(entry.amount),
                    txn_amount_inr=amt_inr,
                    txn_currency=entry.currency.value,
                    now_iso=now_iso,
                )

        new_balance = round(float(acct["current_balance"]) + net_delta_acct, 2)
        conn.execute(
            "UPDATE accounts SET current_balance = ?, last_synced_at = ? WHERE id = ?",
            (new_balance, now_iso, req.account_id),
        )
        audit_id = log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="MANUAL_TRANSACTION_CREATE",
            resource_type="bank_transaction",
            resource_id=",".join(inserted_ids),
            outcome=AuditOutcome.SUCCESS,
            metadata={"inserted_count": len(inserted_ids), "updated_balance": new_balance},
        )

    placeholders = ",".join("?" for _ in inserted_ids)
    rows = conn.execute(
        f"SELECT * FROM bank_transactions WHERE id IN ({placeholders})",
        inserted_ids,
    ).fetchall()
    return ManualTransactionBulkResponse(
        inserted_count=len(inserted_ids),
        transactions=[row_to_transaction(r) for r in rows],
        updated_account_balance=new_balance,
        audit_log_id=audit_id,
    )


def apply_auto_reconcile(
    conn: sqlite3.Connection,
    client_id: str,
    actor: ActorContext,
) -> AutoReconcileResponse:
    """Run batch deterministic & fuzzy invoice reconciliation across unmatched ledger transactions."""
    now_iso = utcnow_iso()
    with tx(conn):
        matches = _run_auto_reconcile_in_tx(conn, client_id, now_iso)
        sugg_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM bank_transactions WHERE client_id = ? AND reconciliation_status = 'SUGGESTED'",
            (client_id,),
        ).fetchone()
        unm_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM bank_transactions WHERE client_id = ? AND reconciliation_status = 'UNMATCHED'",
            (client_id,),
        ).fetchone()
        audit_id = log_audit(
            conn,
            client_id=client_id,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="AUTO_RECONCILE",
            resource_type="bank_transaction",
            resource_id=client_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"matched_count": len(matches)},
        )

    return AutoReconcileResponse(
        client_id=client_id,
        matched_count=len(matches),
        suggested_count=int(sugg_row["cnt"]) if sugg_row else 0,
        unmatched_count=int(unm_row["cnt"]) if unm_row else 0,
        matches=matches,
        audit_log_id=audit_id,
    )


def reconcile_invoice_manual(
    conn: sqlite3.Connection,
    invoice_id: str,
    req: InvoiceReconcileRequest,
    actor: ActorContext,
    invoice_row_mapper,
) -> InvoiceReconcileResponse:
    """Manually link a specific invoice to a bank transaction atomically."""
    cid = (req.client_id or actor.client_id).strip()
    inv = conn.execute(
        "SELECT * FROM invoices WHERE id = ? AND client_id = ?",
        (invoice_id, cid),
    ).fetchone()
    if not inv:
        raise ApiError(
            status_code=404,
            code="INVOICE_NOT_FOUND",
            message=f"Invoice '{invoice_id}' not found for client '{cid}'.",
            request_id=actor.request_id,
        )

    txn = conn.execute(
        "SELECT * FROM bank_transactions WHERE id = ? AND client_id = ?",
        (req.transaction_id, cid),
    ).fetchone()
    if not txn:
        raise ApiError(
            status_code=404,
            code="TRANSACTION_NOT_FOUND",
            message=f"Transaction '{req.transaction_id}' not found for client '{cid}'.",
            request_id=actor.request_id,
        )

    now_iso = utcnow_iso()
    matched_amt = float(req.matched_amount) if req.matched_amount is not None else float(txn["amount"])
    with tx(conn):
        if req.matched_amount is not None and inv["currency"] == txn["currency"]:
            inv_amt_inr = round(matched_amt * float(txn["fx_rate_to_inr"]), 2)
        else:
            inv_amt_inr = float(txn["amount_inr"])
        _apply_invoice_match_in_tx(
            conn,
            client_id=cid,
            txn_id=req.transaction_id,
            invoice_id=invoice_id,
            matched_amount_in_txn_ccy=matched_amt,
            txn_amount_inr=inv_amt_inr,
            txn_currency=txn["currency"],
            now_iso=now_iso,
        )
        audit_id = log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="INVOICE_RECONCILE",
            resource_type="invoice",
            resource_id=invoice_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"transaction_id": req.transaction_id, "matched_amount": matched_amt},
        )

    inv_updated = conn.execute("SELECT * FROM invoices WHERE id = ?", (invoice_id,)).fetchone()
    txn_updated = conn.execute("SELECT * FROM bank_transactions WHERE id = ?", (req.transaction_id,)).fetchone()
    return InvoiceReconcileResponse(
        invoice=invoice_row_mapper(inv_updated),
        transaction=row_to_transaction(txn_updated),
        audit_log_id=audit_id,
    )
