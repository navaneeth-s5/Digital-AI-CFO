"""Automated tests for strict RBAC, synchronous consent revocation, RM redaction, & referral workflow."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from db import get_connection  # noqa: E402
from main import app  # noqa: E402


def _mock_fx_offline(*_args, **_kwargs):
    raise httpx.ConnectError("Offline test environment")


class TestGovernanceAndRm(unittest.TestCase):
    """Covers GOV-01 through GOV-03 plus consent scope minimization and referral lifecycle."""

    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._prev_db = os.environ.get("SME_CFO_DB_PATH")
        self._prev_llm = os.environ.get("SME_CFO_DISABLE_LIVE_LLM")
        self._prev_seed = os.environ.get("SME_CFO_SEED_DEMO")
        self._prev_header_auth = os.environ.get("SME_CFO_ALLOW_HEADER_AUTH")
        os.environ["SME_CFO_DB_PATH"] = str(Path(self._tmp_dir.name) / "test_gov.db")
        os.environ["SME_CFO_DISABLE_LIVE_LLM"] = "1"
        os.environ["SME_CFO_SEED_DEMO"] = "1"
        os.environ["SME_CFO_ALLOW_HEADER_AUTH"] = "1"
        self._httpx_patcher = patch("services.fx_service.httpx.get", side_effect=_mock_fx_offline)
        self._httpx_patcher.start()
        self._client_cm = TestClient(app)
        self.client = self._client_cm.__enter__()

    def tearDown(self) -> None:
        self._client_cm.__exit__(None, None, None)
        self._httpx_patcher.stop()
        if self._prev_db is None:
            os.environ.pop("SME_CFO_DB_PATH", None)
        else:
            os.environ["SME_CFO_DB_PATH"] = self._prev_db
        if self._prev_header_auth is None:
            os.environ.pop("SME_CFO_ALLOW_HEADER_AUTH", None)
        else:
            os.environ["SME_CFO_ALLOW_HEADER_AUTH"] = self._prev_header_auth
        if self._prev_llm is None:
            os.environ.pop("SME_CFO_DISABLE_LIVE_LLM", None)
        else:
            os.environ["SME_CFO_DISABLE_LIVE_LLM"] = self._prev_llm
        if self._prev_seed is None:
            os.environ.pop("SME_CFO_SEED_DEMO", None)
        else:
            os.environ["SME_CFO_SEED_DEMO"] = self._prev_seed
        self._tmp_dir.cleanup()

    def test_gov01_rbac_blocks_cross_role_access(self) -> None:
        """GOV-01: Cross-role requests return 403 ErrorResponse and append DENIED rows to audit_logs."""
        # 1. MSME_OWNER blocked from /api/rm/portfolio
        r1 = self.client.get(
            "/api/rm/portfolio",
            headers={"X-Actor-Role": "MSME_OWNER", "X-Client-Id": "msme_acme_exports"},
        )
        self.assertEqual(r1.status_code, 403, r1.text)
        e1 = r1.json()["error"]
        self.assertEqual(e1["code"], "RBAC_FORBIDDEN")
        self.assertTrue(e1["request_id"].startswith("req_"))

        # 2. BANK_RM blocked from /api/bank-statements/commit
        r2 = self.client.post(
            "/api/bank-statements/commit",
            headers={"X-Actor-Role": "BANK_RM", "X-Client-Id": "msme_acme_exports"},
            json={
                "batch_id": "batch_dummy",
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "rows": [],
            },
        )
        self.assertEqual(r2.status_code, 403, r2.text)
        self.assertEqual(r2.json()["error"]["code"], "RBAC_FORBIDDEN")

        # 3. BANK_RM blocked from /api/governance/consents/{id}/revoke
        r3 = self.client.post(
            "/api/governance/consents/cons_acme_rm_01/revoke",
            headers={"X-Actor-Role": "BANK_RM", "X-Client-Id": "msme_acme_exports"},
            json={"reason": "Unauthorized revoke attempt"},
        )
        self.assertEqual(r3.status_code, 403, r3.text)
        self.assertEqual(r3.json()["error"]["code"], "RBAC_FORBIDDEN")

        conn = get_connection()
        try:
            denied_rows = conn.execute(
                """
                SELECT actor_role, action, outcome FROM audit_logs
                WHERE client_id = 'msme_acme_exports' AND outcome = 'DENIED'
                ORDER BY rowid ASC
                """
            ).fetchall()
            denied_pairs = {(r["actor_role"], r["action"]) for r in denied_rows}
            self.assertIn(("MSME_OWNER", "RM_ACCESS_DENIED"), denied_pairs)
            self.assertIn(("BANK_RM", "STATEMENT_COMMIT"), denied_pairs)
            self.assertIn(("BANK_RM", "CONSENT_REVOKE"), denied_pairs)
        finally:
            conn.close()

    def test_gov02_consent_revocation_immediately_blocks_rm_brief(self) -> None:
        """GOV-02: Revoking consent immediately blocks RM brief (403 CONSENT_REVOKED) & redacts portfolio."""
        # 1. BANK_RM fetches brief while consent is ACTIVE -> 200 OK, raw data withheld by scope minimization
        brief_ok = self.client.get(
            "/api/rm/clients/msme_acme_exports/brief",
            headers={"X-Actor-Role": "BANK_RM"},
        )
        self.assertEqual(brief_ok.status_code, 200, brief_ok.text)
        brief_data = brief_ok.json()
        self.assertEqual(brief_data["consent_id"], "cons_acme_rm_01")
        self.assertIsNone(brief_data["raw_transactions"])
        self.assertIsNone(brief_data["raw_invoices"])

        # 2. MSME_OWNER revokes active consent
        rev_resp = self.client.post(
            "/api/governance/consents/cons_acme_rm_01/revoke",
            headers={"X-Actor-Role": "MSME_OWNER"},
            json={"reason": "Board paused external RM sharing"},
        )
        self.assertEqual(rev_resp.status_code, 200, rev_resp.text)
        self.assertEqual(rev_resp.json()["consent"]["status"], "REVOKED")

        # 3. BANK_RM re-fetches brief -> immediately 403 CONSENT_REVOKED
        brief_blocked = self.client.get(
            "/api/rm/clients/msme_acme_exports/brief",
            headers={"X-Actor-Role": "BANK_RM"},
        )
        self.assertEqual(brief_blocked.status_code, 403, brief_blocked.text)
        self.assertEqual(brief_blocked.json()["error"]["code"], "CONSENT_REVOKED")

        # 4. BANK_RM assistant query on that client also blocked synchronously
        rm_assist = self.client.post(
            "/api/assistant/query",
            headers={"X-Actor-Role": "BANK_RM"},
            json={"client_id": "msme_acme_exports", "question": "Cashflow status?", "mode": "RM"},
        )
        self.assertEqual(rm_assist.status_code, 403, rm_assist.text)
        self.assertEqual(rm_assist.json()["error"]["code"], "CONSENT_REVOKED")

        # 5. /api/rm/portfolio strictly redacts financial metrics for msme_acme_exports
        port_resp = self.client.get("/api/rm/portfolio", headers={"X-Actor-Role": "BANK_RM"})
        self.assertEqual(port_resp.status_code, 200, port_resp.text)
        acme = next(c for c in port_resp.json()["clients"] if c["client_id"] == "msme_acme_exports")
        self.assertEqual(acme["consent_status"], "REVOKED")
        for redacted_field in (
            "health_score",
            "risk_band",
            "primary_bank_share_pct",
            "total_cash_balance_inr",
            "projected_30d_gap_inr",
            "fx_exposure_inr",
            "opportunity_signal",
        ):
            self.assertIsNone(acme[redacted_field], f"Expected {redacted_field} redacted to None")

        # 6. Audit trail records CONSENT_REVOKE (SUCCESS) and RM_BRIEF_VIEW (DENIED)
        logs_resp = self.client.get(
            "/api/governance/audit-logs?client_id=msme_acme_exports",
            headers={"X-Actor-Role": "AUDITOR"},
        )
        self.assertEqual(logs_resp.status_code, 200)
        log_entries = [(l["action"], l["outcome"]) for l in logs_resp.json()]
        self.assertIn(("CONSENT_REVOKE", "SUCCESS"), log_entries)
        self.assertIn(("RM_BRIEF_VIEW", "DENIED"), log_entries)

    def test_gov03_working_capital_referral_requires_msme_approval(self) -> None:
        """GOV-03: Only MSME_OWNER can approve referrals -> SENT_TO_RM -> consent -> RM_IN_PROGRESS."""
        # 0. RM cannot advance a DRAFT_SUGGESTION referral before MSME approval
        premature = self.client.post(
            "/api/rm/clients/msme_acme_exports/actions",
            headers={"X-Actor-Role": "BANK_RM"},
            json={"referral_id": "ref_acme_01", "new_status": "RM_IN_PROGRESS"},
        )
        self.assertEqual(premature.status_code, 403, premature.text)
        self.assertEqual(premature.json()["error"]["code"], "REFERRAL_NOT_APPROVED")

        # 1. MSME_FINANCE blocked from approving referral (403)
        fin_attempt = self.client.post(
            "/api/working-capital/referrals/ref_acme_01/approve",
            headers={"X-Actor-Role": "MSME_FINANCE"},
            json={"approved_by": "usr_rohan_kapoor"},
        )
        self.assertEqual(fin_attempt.status_code, 403, fin_attempt.text)
        self.assertEqual(fin_attempt.json()["error"]["code"], "RBAC_FORBIDDEN")

        # 2. BANK_RM blocked from approving referral (403)
        rm_attempt = self.client.post(
            "/api/working-capital/referrals/ref_acme_01/approve",
            headers={"X-Actor-Role": "BANK_RM"},
            json={"approved_by": "rm_vikram_mehta"},
        )
        self.assertEqual(rm_attempt.status_code, 403, rm_attempt.text)

        # 3. MSME_OWNER approves referral -> SENT_TO_RM + ACTIVE WORKING_CAPITAL_SIGNAL consent
        owner_ok = self.client.post(
            "/api/working-capital/referrals/ref_acme_01/approve",
            headers={"X-Actor-Role": "MSME_OWNER"},
            json={"approved_by": "usr_ananya_rao", "requested_amount_inr": 550000.0},
        )
        self.assertEqual(owner_ok.status_code, 200, owner_ok.text)
        approved_ref = owner_ok.json()
        self.assertEqual(approved_ref["status"], "SENT_TO_RM")
        self.assertEqual(approved_ref["requested_amount_inr"], 550000.0)
        self.assertIsNotNone(approved_ref["consent_id"])

        consents = self.client.get(
            "/api/governance/consents?client_id=msme_acme_exports",
            headers={"X-Actor-Role": "MSME_OWNER"},
        ).json()
        new_cons = next(c for c in consents if c["id"] == approved_ref["consent_id"])
        self.assertEqual(new_cons["status"], "ACTIVE")
        self.assertEqual(new_cons["grantee_role"], "BANK_RM")
        self.assertIn("WORKING_CAPITAL_SIGNAL", new_cons["scopes"])

        # 4. BANK_RM progresses approved referral to RM_IN_PROGRESS
        rm_prog = self.client.post(
            "/api/rm/clients/msme_acme_exports/actions",
            headers={"X-Actor-Role": "BANK_RM"},
            json={
                "referral_id": "ref_acme_01",
                "new_status": "RM_IN_PROGRESS",
                "rm_notes": "Credit appraisal underway with Mumbai Mid-Corp desk",
            },
        )
        self.assertEqual(rm_prog.status_code, 200, rm_prog.text)
        updated_ref = rm_prog.json()["referral"]
        self.assertEqual(updated_ref["status"], "RM_IN_PROGRESS")
        self.assertEqual(updated_ref["rm_notes"], "Credit appraisal underway with Mumbai Mid-Corp desk")

        # 5. Draft & decline lifecycle check
        draft_resp = self.client.post(
            "/api/working-capital/referrals",
            headers={"X-Actor-Role": "MSME_FINANCE"},
            json={"client_id": "msme_acme_exports", "requested_amount_inr": 300000.0},
        )
        self.assertEqual(draft_resp.status_code, 201, draft_resp.text)
        draft_id = draft_resp.json()["id"]
        self.assertEqual(draft_resp.json()["status"], "DRAFT_SUGGESTION")

        decl_resp = self.client.post(
            f"/api/working-capital/referrals/{draft_id}/decline",
            headers={"X-Actor-Role": "MSME_OWNER"},
            json={"reason": "Not needed this month"},
        )
        self.assertEqual(decl_resp.status_code, 200, decl_resp.text)
        self.assertEqual(decl_resp.json()["status"], "DECLINED_BY_MSME")


if __name__ == "__main__":
    unittest.main()
