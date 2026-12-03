"""Enterprise authentication & session management service."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

from models import (
    ActorRole,
    AuthResponse,
    LoginRequest,
    LogoutResponse,
    RegisterRequest,
    UserProfile,
    UserProfileUpdateRequest,
)
from services.governance_service import ApiError, new_id

PBKDF2_ITERATIONS = 100_000
SESSION_TTL_HOURS = 24


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _hash_password(password: str) -> str:
    """Hash password using PBKDF2-HMAC-SHA256 with a 16-byte random salt."""
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return f"{salt.hex()}:{dk.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    """Verify password against stored `salt_hex:dk_hex` using constant-time comparison."""
    try:
        salt_hex, dk_hex = stored_hash.split(":", 1)
        salt = bytes.fromhex(salt_hex)
        expected_dk = bytes.fromhex(dk_hex)
    except ValueError:
        return False
    actual_dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return hmac.compare_digest(actual_dk, expected_dk)


def _row_to_user_profile(row: sqlite3.Row) -> UserProfile:
    return UserProfile(
        id=row["id"],
        email=row["email"],
        full_name=row["full_name"],
        role=ActorRole(row["role"]),
        client_id=row["client_id"],
        is_active=bool(row["is_active"]),
        created_at=row["created_at"],
    )


def _create_session(conn: sqlite3.Connection, user_id: str) -> tuple[str, str]:
    """Create a 24h session token in auth_sessions and return (token, expires_at_iso)."""
    now = _utc_now()
    expires_at = (now + timedelta(hours=SESSION_TTL_HOURS)).isoformat()
    created_at = now.isoformat()
    token = secrets.token_urlsafe(32)
    conn.execute(
        """
        INSERT INTO auth_sessions (token, user_id, expires_at, created_at)
        VALUES (?, ?, ?, ?)
        """,
        (token, user_id, expires_at, created_at),
    )
    return token, expires_at


def register_user(conn: sqlite3.Connection, req: RegisterRequest) -> AuthResponse:
    """Register a new user, persist PBKDF2 hash, and issue an initial 24h session token."""
    email = req.email.strip().lower()
    existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
    if existing is not None:
        raise ApiError(
            status_code=409,
            code="EMAIL_ALREADY_REGISTERED",
            message=f"An account with email '{email}' already exists.",
        )

    user_id = new_id("usr")
    now_iso = _utc_now().isoformat()
    password_hash = _hash_password(req.password)

    conn.execute(
        """
        INSERT INTO users (id, email, full_name, password_hash, role, client_id, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
        """,
        (
            user_id,
            email,
            req.full_name.strip(),
            password_hash,
            req.role.value,
            req.client_id.strip(),
            now_iso,
        ),
    )
    token, expires_at = _create_session(conn, user_id)
    row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return AuthResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=_row_to_user_profile(row),
    )


def login_user(conn: sqlite3.Connection, req: LoginRequest) -> AuthResponse:
    """Authenticate user credentials and issue a 24h Bearer session token."""
    email = req.email.strip().lower()
    row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if row is None or not _verify_password(req.password, row["password_hash"]):
        raise ApiError(
            status_code=401,
            code="INVALID_CREDENTIALS",
            message="Invalid email or password.",
        )
    if not bool(row["is_active"]):
        raise ApiError(
            status_code=403,
            code="USER_DISABLED",
            message="User account is disabled.",
        )

    token, expires_at = _create_session(conn, row["id"])
    return AuthResponse(
        access_token=token,
        token_type="bearer",
        expires_at=expires_at,
        user=_row_to_user_profile(row),
    )


def logout_user(conn: sqlite3.Connection, token: str) -> LogoutResponse:
    """Invalidate the given Bearer session token."""
    conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token,))
    return LogoutResponse(logged_out=True, message="Session terminated.")


def get_user_by_token(conn: sqlite3.Connection, token: str) -> UserProfile | None:
    """Resolve an active, non-expired Bearer token to its UserProfile, or None if invalid/expired."""
    row = conn.execute(
        """
        SELECT u.*, s.expires_at
        FROM auth_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ? AND u.is_active = 1
        """,
        (token,),
    ).fetchone()
    if row is None:
        return None

    try:
        expires_at = datetime.fromisoformat(row["expires_at"])
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
    except ValueError:
        return None

    if expires_at <= _utc_now():
        conn.execute("DELETE FROM auth_sessions WHERE token = ?", (token,))
        return None

    return _row_to_user_profile(row)


def update_user_profile(
    conn: sqlite3.Connection,
    user_id: str,
    req: UserProfileUpdateRequest,
) -> UserProfile:
    """Update the authenticated user's full_name and return the updated UserProfile."""
    full_name = req.full_name.strip()
    if not full_name:
        raise ApiError(
            status_code=400,
            code="VALIDATION_ERROR",
            message="full_name must be non-empty.",
        )

    conn.execute("UPDATE users SET full_name = ? WHERE id = ?", (full_name, user_id))
    conn.commit()
    row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if row is None:
        raise ApiError(
            status_code=404,
            code="USER_NOT_FOUND",
            message="Authenticated user not found.",
        )
    return _row_to_user_profile(row)
