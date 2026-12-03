"""Enterprise authentication router (/api/auth/*)."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Header, status

from db import get_connection
from models import (
    AuthResponse,
    LoginRequest,
    LogoutResponse,
    RegisterRequest,
    UserProfile,
    UserProfileUpdateRequest,
)
from services.auth_service import (
    get_user_by_token,
    login_user,
    logout_user,
    register_user,
    update_user_profile,
)
from services.governance_service import ApiError

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


def _extract_bearer_token(authorization: Optional[str]) -> str:
    if not authorization or not authorization.strip().lower().startswith("bearer "):
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization Bearer token.",
        )
    token = authorization.strip()[7:].strip()
    if not token:
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization Bearer token.",
        )
    return token


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(req: RegisterRequest) -> AuthResponse:
    """Register a new user account and issue a 24h Bearer session token."""
    conn = get_connection()
    try:
        return register_user(conn, req)
    finally:
        conn.close()


@router.post("/login", response_model=AuthResponse, status_code=status.HTTP_200_OK)
def login(req: LoginRequest) -> AuthResponse:
    """Authenticate an existing user and issue a 24h Bearer session token."""
    conn = get_connection()
    try:
        return login_user(conn, req)
    finally:
        conn.close()


@router.post("/logout", response_model=LogoutResponse, status_code=status.HTTP_200_OK)
def logout(authorization: Optional[str] = Header(default=None, alias="Authorization")) -> LogoutResponse:
    """Invalidate the caller's Bearer session token."""
    token = _extract_bearer_token(authorization)
    conn = get_connection()
    try:
        return logout_user(conn, token)
    finally:
        conn.close()


@router.get("/me", response_model=UserProfile, status_code=status.HTTP_200_OK)
def get_me(authorization: Optional[str] = Header(default=None, alias="Authorization")) -> UserProfile:
    """Return the authenticated user's profile."""
    token = _extract_bearer_token(authorization)
    conn = get_connection()
    try:
        user = get_user_by_token(conn, token)
        if user is None:
            raise ApiError(
                status_code=401,
                code="UNAUTHORIZED",
                message="Invalid or expired session token.",
            )
        return user
    finally:
        conn.close()


@router.patch("/me", response_model=UserProfile, status_code=status.HTTP_200_OK)
def patch_me(
    req: UserProfileUpdateRequest,
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
) -> UserProfile:
    """Update the authenticated user's profile."""
    token = _extract_bearer_token(authorization)
    conn = get_connection()
    try:
        user = get_user_by_token(conn, token)
        if user is None:
            raise ApiError(
                status_code=401,
                code="UNAUTHORIZED",
                message="Invalid or expired session token.",
            )
        return update_user_profile(conn, user.id, req)
    finally:
        conn.close()
