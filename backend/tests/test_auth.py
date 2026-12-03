"""Enterprise authentication & session security tests (/api/auth/* and Bearer enforcement)."""

from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from db import get_connection, init_db
from main import app


class TestAuthAndSessions(unittest.TestCase):
    """Verify registration, login, Bearer token enforcement, /api/auth/me, and logout."""

    def setUp(self) -> None:
        self._orig_db_path = os.environ.get("SME_CFO_DB_PATH")
        self._orig_header_auth = os.environ.get("SME_CFO_ALLOW_HEADER_AUTH")
        self._tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp_dir.name) / "test_auth.db"
        os.environ["SME_CFO_DB_PATH"] = str(self.db_path)
        os.environ.pop("SME_CFO_ALLOW_HEADER_AUTH", None)
        init_db(self.db_path)
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self._tmp_dir.cleanup()
        if self._orig_db_path is None:
            os.environ.pop("SME_CFO_DB_PATH", None)
        else:
            os.environ["SME_CFO_DB_PATH"] = self._orig_db_path
        if self._orig_header_auth is None:
            os.environ.pop("SME_CFO_ALLOW_HEADER_AUTH", None)
        else:
            os.environ["SME_CFO_ALLOW_HEADER_AUTH"] = self._orig_header_auth

    def test_auth_lifecycle_and_bearer_protection(self) -> None:
        """Register -> duplicate 409 -> login -> wrong password 401 -> /me -> /clients 401/200 -> logout."""
        # 1. Protected endpoint without Bearer token returns 401
        unauth_res = self.client.get("/api/clients")
        self.assertEqual(unauth_res.status_code, 401)
        self.assertEqual(unauth_res.json()["error"]["code"], "UNAUTHORIZED")

        # 2. Register new user -> 201
        reg_payload = {
            "email": "cfo@lucidplus.ai",
            "full_name": "Lucid CFO",
            "password": "StrongPassword123!",
            "role": "MSME_OWNER",
            "client_id": "cli_test_01",
        }
        reg_res = self.client.post("/api/auth/register", json=reg_payload)
        self.assertEqual(reg_res.status_code, 201, reg_res.text)
        reg_body = reg_res.json()
        self.assertIn("access_token", reg_body)
        self.assertEqual(reg_body["token_type"], "bearer")
        self.assertEqual(reg_body["user"]["email"], "cfo@lucidplus.ai")

        # 3. Duplicate email registration -> 409
        dup_res = self.client.post("/api/auth/register", json=reg_payload)
        self.assertEqual(dup_res.status_code, 409)
        self.assertEqual(dup_res.json()["error"]["code"], "EMAIL_ALREADY_REGISTERED")

        # 4. Wrong password login -> 401
        bad_login = self.client.post(
            "/api/auth/login",
            json={"email": "cfo@lucidplus.ai", "password": "WrongPassword!"},
        )
        self.assertEqual(bad_login.status_code, 401)

        # 5. Valid login -> 200
        login_res = self.client.post(
            "/api/auth/login",
            json={"email": "cfo@lucidplus.ai", "password": "StrongPassword123!"},
        )
        self.assertEqual(login_res.status_code, 200, login_res.text)
        token = login_res.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # 6. /api/auth/me -> 200
        me_res = self.client.get("/api/auth/me", headers=headers)
        self.assertEqual(me_res.status_code, 200, me_res.text)
        self.assertEqual(me_res.json()["email"], "cfo@lucidplus.ai")
        self.assertEqual(me_res.json()["role"], "MSME_OWNER")

        # 7. Protected /api/clients with Bearer token -> 200
        clients_res = self.client.get("/api/clients", headers=headers)
        self.assertEqual(clients_res.status_code, 200, clients_res.text)

        # 8. Logout invalidates token
        logout_res = self.client.post("/api/auth/logout", headers=headers)
        self.assertEqual(logout_res.status_code, 200)
        self.assertTrue(logout_res.json()["logged_out"])

        # 9. Token no longer works on /api/auth/me or /api/clients
        self.assertEqual(self.client.get("/api/auth/me", headers=headers).status_code, 401)
        self.assertEqual(self.client.get("/api/clients", headers=headers).status_code, 401)


if __name__ == "__main__":
    unittest.main()
