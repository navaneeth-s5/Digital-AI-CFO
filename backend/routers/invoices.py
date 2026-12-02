"""Invoice OCR, batch sample ingestion, human review edits, page rendering, and reconciliation."""

from __future__ import annotations

import json
import sqlite3
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile, status

from config import DEFAULT_CLIENT_ID
from db import get_db, tx
from models import (
    ActorRole,
    AuditOutcome,
    IngestSamplesRequest,
    IngestSamplesResponse,
    InvoiceDirection,
    InvoiceDocType,
    InvoicePatchRequest,
    InvoiceReconcileRequest,
    InvoiceReconcileResponse,
    InvoiceRecord,
    InvoicesListResponse,
)
from services.fx_service import get_rate_to_inr
from services.governance_service import ActorContext, ApiError, log_audit, require_roles, utcnow_iso
from services.ocr_service import (
    ingest_sample_invoices,
    process_invoice_bytes,
    render_invoice_page_png,
    row_to_invoice,
)
from services.reconciliation_service import reconcile_invoice_manual

router = APIRouter(prefix="/api/invoices", tags=["invoices-ocr"])


@router.post("/upload", response_model=InvoiceRecord, status_code=status.HTTP_201_CREATED)
async def upload_invoice(
    file: UploadFile = File(...),
    client_id: str = Form(default=DEFAULT_CLIENT_ID),
    direction_hint: Optional[str] = Form(default=None),
    ocr_all_pages: bool = Form(default=False),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="INVOICE_UPLOAD_OCR",
            resource_type="invoice",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> InvoiceRecord:
    """Upload a PDF/PNG/JPG invoice and extract fields via pypdfium2 + RapidOCR/Tesseract."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise ApiError(
            status_code=400,
            code="EMPTY_FILE",
            message="Uploaded invoice file is empty.",
            request_id=actor.request_id,
        )
    dir_hint: Optional[InvoiceDirection] = None
    if direction_hint and direction_hint.strip():
        try:
            dir_hint = InvoiceDirection(direction_hint.strip().upper())
        except ValueError as exc:
            raise ApiError(
                status_code=400,
                code="INVALID_DIRECTION",
                message=f"Unsupported direction_hint '{direction_hint}'.",
                request_id=actor.request_id,
            ) from exc

    rec, _skipped = process_invoice_bytes(
        conn,
        raw_bytes=raw_bytes,
        filename=file.filename or "invoice.pdf",
        client_id=client_id or actor.client_id,
        actor=actor,
        direction_hint=dir_hint,
        ocr_all_pages=ocr_all_pages,
        force=True,
        save_upload=True,
    )
    return rec


@router.post("/ingest-samples", response_model=IngestSamplesResponse)
def ingest_samples(
    req: IngestSamplesRequest = IngestSamplesRequest(),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="INVOICE_SAMPLE_INGEST",
            resource_type="invoice",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> IngestSamplesResponse:
    """Process all 7 real scanned client invoices in sample_data/client_invoices/ with idempotency."""
    return ingest_sample_invoices(
        conn,
        client_id=req.client_id or actor.client_id,
        actor=actor,
        force=req.force,
        ocr_all_pages=req.ocr_all_pages,
    )


@router.get("", response_model=InvoicesListResponse)
def list_invoices(
    client_id: Optional[str] = Query(default=None),
    doc_type: Optional[str] = Query(default=None),
    currency: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    direction: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="INVOICES_LIST",
            resource_type="invoice",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> InvoicesListResponse:
    """Return filtered invoice register for a client."""
    cid = client_id or actor.client_id
    where_clauses = ["client_id = ?"]
    params: list[Any] = [cid]
    if doc_type:
        where_clauses.append("doc_type = ?")
        params.append(doc_type.strip().upper())
    if currency:
        where_clauses.append("currency = ?")
        params.append(currency.strip().upper())
    if status_filter:
        where_clauses.append("status = ?")
        params.append(status_filter.strip().upper())
    if direction:
        where_clauses.append("direction = ?")
        params.append(direction.strip().upper())
    if search:
        where_clauses.append(
            "(LOWER(invoice_number) LIKE ? OR LOWER(counterparty_name) LIKE ? OR LOWER(COALESCE(source_filename, '')) LIKE ?)"
        )
        like = f"%{search.strip().lower()}%"
        params.extend([like, like, like])

    where_sql = " AND ".join(where_clauses)
    rows = conn.execute(
        f"SELECT * FROM invoices WHERE {where_sql} ORDER BY issue_date DESC, created_at DESC",
        params,
    ).fetchall()
    invoices = [row_to_invoice(r) for r in rows]
    return InvoicesListResponse(total=len(invoices), invoices=invoices)


@router.patch("/{invoice_id}", response_model=InvoiceRecord)
def patch_invoice(
    invoice_id: str,
    req: InvoicePatchRequest,
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="INVOICE_REVIEW_UPDATE",
            resource_type="invoice",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> InvoiceRecord:
    """Apply human-review edits to an invoice and recompute signed & INR-normalized totals."""
    cid = client_id or actor.client_id
    existing = conn.execute(
        "SELECT * FROM invoices WHERE id = ? AND client_id = ?",
        (invoice_id, cid),
    ).fetchone()
    if not existing:
        raise ApiError(
            status_code=404,
            code="INVOICE_NOT_FOUND",
            message=f"Invoice '{invoice_id}' not found for client '{cid}'.",
            request_id=actor.request_id,
        )

    doc_type = req.doc_type.value if req.doc_type else existing["doc_type"]
    direction = req.direction.value if req.direction else existing["direction"]
    currency = req.currency.value if req.currency else existing["currency"]
    gross = float(req.gross_amount) if req.gross_amount is not None else float(existing["gross_amount"])
    subtotal = float(req.subtotal_amount) if req.subtotal_amount is not None else float(existing["subtotal_amount"])
    tax = float(req.tax_amount) if req.tax_amount is not None else float(existing["tax_amount"])

    signed = -abs(gross) if doc_type == InvoiceDocType.CREDIT_NOTE.value else abs(gross)
    fx_rate = get_rate_to_inr(conn, currency)
    signed_inr = round(signed * fx_rate, 2)
    now_iso = utcnow_iso()

    line_items_json = (
        json.dumps([it.model_dump() for it in req.line_items])
        if req.line_items is not None
        else existing["line_items_json"]
    )

    with tx(conn):
        conn.execute(
            """
            UPDATE invoices SET
                doc_type = ?,
                direction = ?,
                invoice_number = COALESCE(?, invoice_number),
                po_number = COALESCE(?, po_number),
                reference_invoice_number = COALESCE(?, reference_invoice_number),
                counterparty_name = COALESCE(?, counterparty_name),
                counterparty_tax_id = COALESCE(?, counterparty_tax_id),
                issue_date = COALESCE(?, issue_date),
                due_date = COALESCE(?, due_date),
                currency = ?,
                subtotal_amount = ?,
                tax_amount = ?,
                gross_amount = ?,
                signed_amount = ?,
                fx_rate_to_inr = ?,
                signed_amount_inr = ?,
                status = COALESCE(?, status),
                line_items_json = ?,
                human_reviewed = ?,
                updated_at = ?
            WHERE id = ?
            """,
            (
                doc_type,
                direction,
                req.invoice_number,
                req.po_number,
                req.reference_invoice_number,
                req.counterparty_name,
                req.counterparty_tax_id,
                req.issue_date,
                req.due_date,
                currency,
                round(subtotal, 2),
                round(tax, 2),
                round(gross, 2),
                round(signed, 2),
                round(fx_rate, 4),
                signed_inr,
                req.status.value if req.status else None,
                line_items_json,
                1 if (req.human_reviewed is None or req.human_reviewed) else 0,
                now_iso,
                invoice_id,
            ),
        )
        log_audit(
            conn,
            client_id=cid,
            actor_id=actor.actor_id,
            actor_role=actor.actor_role,
            action="INVOICE_REVIEW_UPDATE",
            resource_type="invoice",
            resource_id=invoice_id,
            outcome=AuditOutcome.SUCCESS,
            metadata={"updated_fields": req.model_dump(exclude_none=True)},
        )

    updated = conn.execute("SELECT * FROM invoices WHERE id = ?", (invoice_id,)).fetchone()
    return row_to_invoice(updated)


@router.post("/{invoice_id}/reconcile", response_model=InvoiceReconcileResponse)
def reconcile_invoice(
    invoice_id: str,
    req: InvoiceReconcileRequest,
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE),
            action="INVOICE_RECONCILE",
            resource_type="invoice",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> InvoiceReconcileResponse:
    """Reconcile an invoice against a bank transaction atomically."""
    return reconcile_invoice_manual(conn, invoice_id, req, actor, row_to_invoice)


@router.get("/{invoice_id}/page/{page_num}")
def get_invoice_page_image(
    invoice_id: str,
    page_num: int,
    client_id: Optional[str] = Query(default=None),
    actor: ActorContext = Depends(
        require_roles(
            (ActorRole.MSME_OWNER, ActorRole.MSME_FINANCE, ActorRole.AUDITOR),
            action="INVOICE_PAGE_RENDER",
            resource_type="invoice",
        )
    ),
    conn: sqlite3.Connection = Depends(get_db),
) -> Response:
    """Render a scanned invoice page as PNG for split-view UI inspection."""
    png_bytes = render_invoice_page_png(
        conn,
        invoice_id=invoice_id,
        page_num=page_num,
        client_id=client_id or actor.client_id,
    )
    return Response(content=png_bytes, media_type="image/png")
