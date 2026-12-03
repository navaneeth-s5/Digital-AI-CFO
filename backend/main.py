"""FastAPI application entrypoint for SME Digital CFO."""

from __future__ import annotations

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from db import get_connection, init_db
from models import ErrorDetail, ErrorResponse
from routers import (
    auth,
    auth_governance,
    bank_statements,
    clients,
    cockpit,
    forecast,
    fx,
    invoices,
    rm_workspace,
    working_capital,
)
from seed import seed_database
from services.governance_service import ApiError, new_id


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize SQLite WAL schema and optionally run pilot seed if SME_CFO_SEED_DEMO is enabled."""
    init_db()
    if os.environ.get("SME_CFO_SEED_DEMO", "").strip().lower() in ("1", "true", "yes"):
        conn = get_connection()
        try:
            seed_database(conn)
        finally:
            conn.close()
    yield


app = FastAPI(
    title="SME Digital CFO API",
    version="1.0.0-MVP",
    description="CBS-independent SME Digital CFO & Consent-Gated Bank RM Intelligence Platform",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(ApiError)
async def api_error_handler(_request: Request, exc: ApiError) -> JSONResponse:
    """Serialize ApiError into canonical ErrorResponse JSON envelope."""
    body = ErrorResponse(
        error=ErrorDetail(
            code=exc.code,
            message=exc.message,
            details=exc.details,
            request_id=exc.request_id,
        )
    )
    return JSONResponse(status_code=exc.status_code, content=body.model_dump())


@app.exception_handler(RequestValidationError)
async def validation_error_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
    """Serialize Pydantic validation errors into canonical ErrorResponse JSON envelope."""
    body = ErrorResponse(
        error=ErrorDetail(
            code="VALIDATION_ERROR",
            message="Request payload or query parameters failed validation.",
            details={"errors": exc.errors()},
            request_id=new_id("req"),
        )
    )
    return JSONResponse(status_code=422, content=body.model_dump())


app.include_router(auth.router)
app.include_router(auth_governance.router)
app.include_router(clients.router)
app.include_router(cockpit.router)
app.include_router(forecast.router)
app.include_router(bank_statements.router)
app.include_router(invoices.router)
app.include_router(fx.router)
app.include_router(working_capital.router)
app.include_router(rm_workspace.router)
