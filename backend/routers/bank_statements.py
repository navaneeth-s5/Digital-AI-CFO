"""Universal Bank Statement Importer ("Add Everything"), Accounts, & Transactions Ledger routes."""

from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile, status

from config import DEFAULT_CLIENT_ID
from db import get_db
from models import (
    AccountCreateRequest,
    AccountRecord,
    AccountUpdateRequest,
    ActorRole,
    AutoReconcileRequest,
    AutoReconcileResponse,
    ManualTransactionBulkRequest,
    ManualTransactionBulkResponse,
    StatementBatchSummary,
    StatementCommitRequest,
    StatementCommitResponse,
    StatementParseResponse,
    StatementSampleRequest,
    TransactionsListResponse,
)
from services.governance_service import ActorContext, ApiError, require_roles
from services.reconciliation_service import (
    apply_auto_reconcile,
    commit_statement_batch,
    create_account,
    delete_account,
    insert_manual_transactions,
    list_accounts,
    list_transactions,
    update_account,
)
from services.statement_parser import (
    generate_sample_statement,
    list_statement_batches,
    parse_and_stage_statement,
)

router = APIRouter(prefix="/api", tags=["bank-statements-and-transactions"])


@router.get("/accounts", response_model=list[AccountRecord])
def get_accounts(
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="ACCOUNTS_LIST",
            resource_type="accounts",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[AccountRecord]:
    """List all bank & FX accounts for a client with INR valuations."""
    return list_accounts(conn, client_id or actor.client_id)


@router.post("/accounts", response_model=AccountRecord, status_code=status.HTTP_201_CREATED)
def post_account(
    req: AccountCreateRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="ACCOUNT_CREATE",
            resource_type="account",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> AccountRecord:
    """Create a real bank or FX account for an existing organization."""
    return create_account(conn, req, actor)


@router.patch("/accounts/{account_id}", response_model=AccountRecord)
def patch_account(
    account_id: str,
    req: AccountUpdateRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="ACCOUNT_UPDATE",
            resource_type="account",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> AccountRecord:
    """Update a bank or FX account."""
    return update_account(conn, account_id, req, actor)


@router.delete("/accounts/{account_id}")
def remove_account(
    account_id: str,
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER,),
            action="ACCOUNT_DELETE",
            resource_type="account",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> dict[str, object]:
    """Delete a bank or FX account (MSME_OWNER only)."""
    return delete_account(conn, account_id, actor, client_id=client_id)


@router.post("/bank-statements/parse", response_model=StatementParseResponse)
async def parse_bank_statement(
    file: UploadFile = File(...),
    account_id: str = Form(...),
    client_id: str = Form(default=DEFAULT_CLIENT_ID),
    default_currency: Optional[str] = Form(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="STATEMENT_PARSE",
            resource_type="bank_statement_batch",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> StatementParseResponse:
    """Parse CSV, TSV, XLSX, XLS, or PDF statement preserving 100% of columns, rows, and duplicates."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise ApiError(
            status_code=400,
            code="EMPTY_FILE",
            message="Uploaded bank statement file is empty.",
            request_id=actor.request_id,
        )
    ccy = default_currency.strip().upper() if default_currency and default_currency.strip() else None
    return parse_and_stage_statement(
        conn,
        raw_bytes=raw_bytes,
        filename=file.filename or "statement.csv",
        client_id=client_id or actor.client_id,
        account_id=account_id,
        default_currency=ccy,
        actor=actor,
    )


@router.post("/bank-statements/sample", response_model=StatementParseResponse)
def sample_bank_statement(
    req: StatementSampleRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="STATEMENT_SAMPLE_GENERATE",
            resource_type="bank_statement_batch",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> StatementParseResponse:
    """Generate and stage a realistic 10-row multi-currency sample bank statement."""
    return generate_sample_statement(
        conn,
        client_id=req.client_id or actor.client_id,
        account_id=req.account_id,
        actor=actor,
    )


@router.post("/bank-statements/commit", response_model=StatementCommitResponse)
def commit_bank_statement(
    req: StatementCommitRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="STATEMENT_COMMIT",
            resource_type="bank_statement_batch",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> StatementCommitResponse:
    """Atomically commit staged & user-added rows to bank_transactions, update balance, and auto-reconcile."""
    return commit_statement_batch(conn, req, actor)


@router.get("/bank-statements/batches", response_model=list[StatementBatchSummary])
def get_statement_batches(
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="STATEMENT_BATCHES_LIST",
            resource_type="bank_statement_batch",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> list[StatementBatchSummary]:
    """Return statement batch upload history."""
    return list_statement_batches(conn, client_id or actor.client_id)


@router.get("/transactions", response_model=TransactionsListResponse)
def get_transactions(
    client_id: Optional[str] = Query(default=None),
    account_id: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    direction: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="TRANSACTIONS_LIST",
            resource_type="bank_transaction",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> TransactionsListResponse:
    """Return paginated bank_transactions with deserialized raw_extra_columns, tags, and metadata."""
    return list_transactions(
        conn,
        client_id=client_id or actor.client_id,
        account_id=account_id or None,
        category=category or None,
        direction=direction or None,
        search=search or None,
        limit=limit,
        offset=offset,
    )


@router.post("/transactions/manual", response_model=ManualTransactionBulkResponse, status_code=status.HTTP_201_CREATED)
def post_manual_transactions(
    req: ManualTransactionBulkRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="MANUAL_TRANSACTION_CREATE",
            resource_type="bank_transaction",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> ManualTransactionBulkResponse:
    """Bulk-insert manual off-statement cash/petty/FX entries atomically."""
    return insert_manual_transactions(conn, req, actor)


@router.post("/transactions/auto-reconcile", response_model=AutoReconcileResponse)
def post_auto_reconcile(
    req: AutoReconcileRequest = AutoReconcileRequest(),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="AUTO_RECONCILE",
            resource_type="bank_transaction",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> AutoReconcileResponse:
    """Run batch invoice matching across all unmatched ledger transactions."""
    return apply_auto_reconcile(conn, req.client_id or actor.client_id, actor)
