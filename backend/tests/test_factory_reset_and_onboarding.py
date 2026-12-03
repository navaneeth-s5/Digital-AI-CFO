"""Automated tests for factory-clean startup, zero phantom data, real onboarding CRUD, & factory reset."""

from __future__ import annotations

import io
import os
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from db import get_connection  # noqa: E402
from main import app  # noqa: E402


def _mock_fx_offline(*_args, **_kwargs):
    """Force deterministic FX fallback so onboarding/reset tests never block on network."""
    raise httpx.ConnectError("Offline test environment")


def _make_sample_invoice_png() -> bytes:
    """Create a small in-memory PNG invoice for real OCR upload testing."""
    img = Image.new("RGB", (800, 420), "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 20)
    except OSError:
        font = ImageFont.load_default()
    draw.text((30, 30), "TAX INVOICE", fill="black", font=font)
    draw.text((30, 75), "Invoice Number: INV-REAL-2026-01", fill="black", font=font)
    draw.text((30, 115), "Invoice Date: 01/12/2026", fill="black", font=font)
    draw.text((30, 155), "Currency: INR", fill="black", font=font)
    draw.text((30, 195), "Subtotal: 50000.00", fill="black", font=font)
    draw.text((30, 235), "Total Due: 50000.00", fill="black", font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


BUSINESS_TABLES: tuple[str, ...] = (
    "rm_clients",
    "accounts",
    "bank_statements_batches",
    "bank_transactions",
    "invoices",
    "fx_holdings",
    "consents",
    "working_capital_referrals",
    "agent_runs",
    "audit_logs",
)


class TestFactoryResetAndOnboarding(unittest.TestCase):
    """Verifies zero-dummy-data startup, zero phantom projections, real CRUD, and factory reset."""

    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._prev_db = os.environ.get("SME_CFO_DB_PATH")
        self._prev_llm = os.environ.get("SME_CFO_DISABLE_LIVE_LLM")
        self._prev_seed = os.environ.get("SME_CFO_SEED_DEMO")
        self._prev_upload = os.environ.get("SME_CFO_UPLOADED_INVOICES_DIR")
        self._prev_header_auth = os.environ.get("SME_CFO_ALLOW_HEADER_AUTH")

        os.environ["SME_CFO_DB_PATH"] = str(Path(self._tmp_dir.name) / "factory_clean.db")
        os.environ["SME_CFO_DISABLE_LIVE_LLM"] = "1"
        os.environ["SME_CFO_ALLOW_HEADER_AUTH"] = "1"
        os.environ.pop("SME_CFO_SEED_DEMO", None)
        self._upload_dir = Path(self._tmp_dir.name) / "uploads" / "invoices"
        os.environ["SME_CFO_UPLOADED_INVOICES_DIR"] = str(self._upload_dir)

        self._httpx_patcher = patch("services.fx_service.httpx.get", side_effect=_mock_fx_offline)
        self._httpx_patcher.start()
        self._upload_dir_patcher = patch("services.ocr_service.UPLOADED_INVOICES_DIR", self._upload_dir)
        self._upload_dir_patcher.start()

        self._client_cm = TestClient(app)
        self.client = self._client_cm.__enter__()

    def tearDown(self) -> None:
        self._client_cm.__exit__(None, None, None)
        self._upload_dir_patcher.stop()
        self._httpx_patcher.stop()

        for key, prev in (
            ("SME_CFO_DB_PATH", self._prev_db),
            ("SME_CFO_DISABLE_LIVE_LLM", self._prev_llm),
            ("SME_CFO_SEED_DEMO", self._prev_seed),
            ("SME_CFO_UPLOADED_INVOICES_DIR", self._prev_upload),
            ("SME_CFO_ALLOW_HEADER_AUTH", self._prev_header_auth),
        ):
            if prev is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = prev
        self._tmp_dir.cleanup()

    def _assert_all_business_tables_empty(self) -> None:
        conn = get_connection()
        try:
            for tbl in BUSINESS_TABLES:
                cnt = int(conn.execute(f"SELECT COUNT(*) AS cnt FROM {tbl}").fetchone()["cnt"])
                self.assertEqual(cnt, 0, f"Expected table '{tbl}' to have 0 rows, found {cnt}")
        finally:
            conn.close()

    def test_01_default_startup_is_factory_clean_with_zero_dummy_rows(self) -> None:
        """Default startup without SME_CFO_SEED_DEMO yields 0 rows across all business tables."""
        self._assert_all_business_tables_empty()
        clients_resp = self.client.get("/api/clients")
        self.assertEqual(clients_resp.status_code, 200, clients_resp.text)
        self.assertEqual(clients_resp.json(), [])

    def test_02_empty_db_read_endpoints_return_200_with_zero_phantom_data(self) -> None:
        """All read endpoints return 200 OK with 0.0 metrics and zero phantom forecasts on empty DB."""
        # 1. Cockpit summary
        cockpit = self.client.get("/api/cockpit/summary").json()
        self.assertEqual(cockpit["client_id"], "")
        self.assertEqual(cockpit["business_name"], "Unconfigured Organization")
        self.assertEqual(cockpit["total_cash_balance_inr"], 0.0)
        self.assertEqual(cockpit["available_od_headroom_inr"], 0.0)
        self.assertEqual(cockpit["accounts"], [])
        self.assertEqual(cockpit["open_receivables_inr"], 0.0)
        self.assertEqual(cockpit["open_payables_inr"], 0.0)
        self.assertEqual(cockpit["fx_holdings_total_inr"], 0.0)
        self.assertEqual(cockpit["primary_bank_share_pct"], 0.0)
        self.assertEqual(cockpit["recent_anomalies_count"], 0)
        self.assertEqual(cockpit["top_recommendations"], [])
        self.assertFalse(cockpit["forecast_30d_alert"]["has_shortfall"])
        self.assertEqual(cockpit["forecast_30d_alert"]["projected_gap_inr"], 0.0)
        self.assertEqual(cockpit["forecast_30d_alert"]["confidence_pct"], 0.0)

        # 2. Cash-flow forecast (both omitted client_id and explicit empty client_id="")
        for qs in ("horizon=30", "client_id=&horizon=180"):
            fc_resp = self.client.get(f"/api/forecast/cashflow?{qs}")
            self.assertEqual(fc_resp.status_code, 200, fc_resp.text)
            fc = fc_resp.json()
            self.assertEqual(fc["current_balance_inr"], 0.0)
            self.assertEqual(fc["min_projected_balance_inr"], 0.0)
            self.assertFalse(fc["shortfall_detected"])
            self.assertIsNone(fc["shortfall_date"])
            self.assertEqual(fc["max_gap_inr"], 0.0)
            self.assertEqual(fc["confidence_pct"], 0.0)
            self.assertEqual(fc["what_if_levers"], [])
            self.assertEqual(
                fc["assumptions"],
                [
                    "No financial history recorded yet. Add a bank account, import statements, or upload invoices to project future cash flow."
                ],
            )
            for pt in fc["points"]:
                self.assertEqual(pt["projected_inflow_inr"], 0.0)
                self.assertEqual(pt["projected_outflow_inr"], 0.0)
                self.assertEqual(pt["projected_balance_inr"], 0.0)
                self.assertEqual(pt["lower_band_inr"], 0.0)
                self.assertEqual(pt["upper_band_inr"], 0.0)
                self.assertFalse(pt["shortfall_flag"])

        # 3. AR/AP ageing
        ageing_resp = self.client.get("/api/ar-ap/ageing")
        self.assertEqual(ageing_resp.status_code, 200, ageing_resp.text)
        ageing = ageing_resp.json()
        self.assertEqual(ageing["receivables_buckets"]["total"], 0.0)
        self.assertEqual(ageing["payables_buckets"]["total"], 0.0)
        self.assertEqual(ageing["priority_queue"], [])

        # 4. Business insights
        ins_resp = self.client.get("/api/insights/business")
        self.assertEqual(ins_resp.status_code, 200, ins_resp.text)
        ins = ins_resp.json()
        self.assertEqual(ins["revenue_total_inr"], 0.0)
        self.assertEqual(ins["expense_total_inr"], 0.0)
        self.assertEqual(ins["operating_margin_pct"], 0.0)
        self.assertEqual(ins["monthly_trends"], [])
        self.assertEqual(ins["top_cost_drivers"], [])
        self.assertEqual(ins["anomalies"], [])

        # 5. FX overview & predict
        fx_ov_resp = self.client.get("/api/fx/overview")
        self.assertEqual(fx_ov_resp.status_code, 200, fx_ov_resp.text)
        fx_ov = fx_ov_resp.json()
        self.assertEqual(fx_ov["holdings"], [])
        self.assertEqual(fx_ov["total_held_value_base"], 0.0)
        self.assertEqual(fx_ov["total_net_exposure_base"], 0.0)
        self.assertGreater(len(fx_ov["rates"]), 0)

        fx_pred_resp = self.client.get("/api/fx/predict?pair=USDINR&amount=10000&horizon=7")
        self.assertEqual(fx_pred_resp.status_code, 200, fx_pred_resp.text)
        self.assertEqual(len(fx_pred_resp.json()["trajectory"]), 7)

        # 6. Working capital gap
        wc_resp = self.client.get("/api/working-capital/gap")
        self.assertEqual(wc_resp.status_code, 200, wc_resp.text)
        wc = wc_resp.json()
        self.assertEqual(wc["gap_30d_inr"], 0.0)
        self.assertEqual(wc["gap_180d_inr"], 0.0)
        self.assertEqual(wc["eligible_receivables_collateral_inr"], 0.0)
        self.assertEqual(wc["recommended_amount_inr"], 0.0)
        self.assertEqual(wc["estimated_monthly_carrying_cost_inr"], 0.0)
        self.assertEqual(wc["referrals"], [])
        self.assertNotIn("500,000", wc["rationale"])

        # 7. RM portfolio
        rm_resp = self.client.get("/api/rm/portfolio", headers={"X-Actor-Role": "BANK_RM"})
        self.assertEqual(rm_resp.status_code, 200, rm_resp.text)
        rm_data = rm_resp.json()
        self.assertEqual(rm_data["rm_id"], "ALL")
        self.assertEqual(rm_data["total_clients"], 0)
        self.assertEqual(rm_data["consented_clients_count"], 0)
        self.assertEqual(rm_data["open_approved_referrals_count"], 0)
        self.assertEqual(rm_data["clients"], [])

    def test_03_onboarding_crud_upload_and_factory_reset_restores_zero_state(self) -> None:
        """POST /api/clients + POST /api/accounts + real data + factory-reset restores 0 records."""
        # 1. Onboard real organization with initial bank account
        org_resp = self.client.post(
            "/api/clients",
            json={
                "business_name": "Kaveri Precision Robotics Pvt Ltd",
                "industry": "Industrial Automation",
                "gstin": "29AABCK1234M1Z5",
                "annual_turnover_inr": 45000000.0,
                "base_currency": "INR",
                "relationship_tier": "GROWTH_MSME",
                "primary_bank_share_pct": 85.0,
                "initial_account": {
                    "bank_name": "Kotak Mahindra Bank",
                    "account_number_masked": "XXXX7190",
                    "account_type": "CURRENT",
                    "currency": "INR",
                    "current_balance": 750000.0,
                    "od_limit": 250000.0,
                    "ifsc_or_swift": "KKBK0000421",
                    "is_primary": True,
                },
            },
        )
        self.assertEqual(org_resp.status_code, 201, org_resp.text)
        org = org_resp.json()
        cid = org["client_id"]
        self.assertEqual(org["business_name"], "Kaveri Precision Robotics Pvt Ltd")
        self.assertEqual(len(org["accounts"]), 1)
        primary_acc_id = org["accounts"][0]["id"]

        # GET /api/clients returns the newly created org
        clients_list = self.client.get("/api/clients").json()
        self.assertEqual(len(clients_list), 1)
        self.assertEqual(clients_list[0]["client_id"], cid)

        # 2. Add a second bank/FX account via POST /api/accounts
        acc2_resp = self.client.post(
            "/api/accounts",
            json={
                "client_id": cid,
                "bank_name": "DBS Bank EEFC",
                "account_number_masked": "XXXX8802",
                "account_type": "EEFC_FX",
                "currency": "USD",
                "current_balance": 5000.0,
                "od_limit": 0.0,
                "ifsc_or_swift": "DBSSINBB",
                "is_primary": False,
            },
        )
        self.assertEqual(acc2_resp.status_code, 201, acc2_resp.text)
        acc2_id = acc2_resp.json()["id"]

        # 3. Upload a real CSV bank statement (2 transactions) & commit
        today_str = date.today().isoformat()
        csv_bytes = (
            "Txn Date,Narration,Debit,Credit,Currency\n"
            f"{today_str},NEFT CR-BOSCH AUTOMATION,,180000.00,INR\n"
            f"{today_str},RTGS DR-SIEMENS COMPONENTS,60000.00,,INR\n"
        ).encode("utf-8")
        parse_resp = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("kotak_real.csv", csv_bytes, "text/csv")},
            data={"account_id": primary_acc_id, "client_id": cid},
        )
        self.assertEqual(parse_resp.status_code, 200, parse_resp.text)
        staged = parse_resp.json()
        commit_resp = self.client.post(
            "/api/bank-statements/commit",
            json={
                "batch_id": staged["batch_id"],
                "client_id": cid,
                "account_id": primary_acc_id,
                "rows": staged["rows"],
                "apply_auto_reconcile": True,
            },
        )
        self.assertEqual(commit_resp.status_code, 200, commit_resp.text)
        self.assertEqual(commit_resp.json()["updated_account_balance"], 870000.0)

        # 4. Upload real PNG invoice (writes file to UPLOADED_INVOICES_DIR)
        png_bytes = _make_sample_invoice_png()
        inv_resp = self.client.post(
            "/api/invoices/upload",
            files={"file": ("real_inv.png", png_bytes, "image/png")},
            data={"client_id": cid, "direction_hint": "RECEIVABLE"},
        )
        self.assertEqual(inv_resp.status_code, 201, inv_resp.text)
        self.assertTrue((self._upload_dir / "real_inv.png").exists())

        # 5. Add FX holding & test DELETE /api/fx/holdings/{holding_id}
        fx_add = self.client.post(
            "/api/fx/holdings",
            json={
                "client_id": cid,
                "items": [{"currency": "USD", "held_amount": 5000.0, "holding_type": "EEFC_OR_TREASURY"}],
            },
        )
        self.assertEqual(fx_add.status_code, 200, fx_add.text)
        fx_id = fx_add.json()["holdings"][0]["id"]
        fx_del = self.client.delete(f"/api/fx/holdings/{fx_id}?client_id={cid}")
        self.assertEqual(fx_del.status_code, 200, fx_del.text)
        self.assertTrue(fx_del.json()["deleted"])

        # Re-add FX holding so factory-reset exercises clearing fx_holdings too
        self.client.post(
            "/api/fx/holdings",
            json={
                "client_id": cid,
                "items": [{"currency": "EUR", "held_amount": 2500.0, "holding_type": "EEFC_OR_TREASURY"}],
            },
        )

        # 6. Verify DELETE /api/accounts/{account_id} RBAC (MSME_OWNER only) & deletion
        del_forbidden = self.client.delete(
            f"/api/accounts/{acc2_id}?client_id={cid}",
            headers={"X-Actor-Role": "MSME_FINANCE"},
        )
        self.assertEqual(del_forbidden.status_code, 403, del_forbidden.text)

        del_ok = self.client.delete(
            f"/api/accounts/{acc2_id}?client_id={cid}",
            headers={"X-Actor-Role": "MSME_OWNER"},
        )
        self.assertEqual(del_ok.status_code, 200, del_ok.text)
        self.assertTrue(del_ok.json()["deleted"])

        # 7. Verify forecast with 1 < len(net_series) < 5 uses small non-zero residual_std and 0.0 missing categories
        fc_small = self.client.get(f"/api/forecast/cashflow?client_id={cid}&horizon=30").json()
        self.assertEqual(fc_small["current_balance_inr"], 870000.0)
        self.assertGreater(fc_small["points"][0]["upper_band_inr"] - fc_small["points"][0]["projected_balance_inr"], 0.0)

        # 8. Verify cockpit & RM portfolio reflect real onboarded org
        cockpit_live = self.client.get(f"/api/cockpit/summary?client_id={cid}").json()
        self.assertEqual(cockpit_live["business_name"], "Kaveri Precision Robotics Pvt Ltd")
        self.assertEqual(cockpit_live["total_cash_balance_inr"], 870000.0)

        rm_port = self.client.get("/api/rm/portfolio", headers={"X-Actor-Role": "BANK_RM"}).json()
        self.assertEqual(rm_port["total_clients"], 1)
        self.assertEqual(rm_port["clients"][0]["business_name"], "Kaveri Precision Robotics Pvt Ltd")

        # 9. Factory reset RBAC & confirm guards
        reset_forbidden = self.client.post(
            "/api/governance/factory-reset",
            headers={"X-Actor-Role": "MSME_FINANCE"},
            json={"confirm": True},
        )
        self.assertEqual(reset_forbidden.status_code, 403)

        reset_unconfirmed = self.client.post(
            "/api/governance/factory-reset",
            headers={"X-Actor-Role": "MSME_OWNER"},
            json={"confirm": False},
        )
        self.assertEqual(reset_unconfirmed.status_code, 400)
        self.assertEqual(reset_unconfirmed.json()["error"]["code"], "RESET_CONFIRMATION_REQUIRED")

        # 10. Execute factory reset and confirm 0 rows + uploaded files removed
        reset_ok = self.client.post(
            "/api/governance/factory-reset",
            headers={"X-Actor-Role": "MSME_OWNER"},
            json={"confirm": True},
        )
        self.assertEqual(reset_ok.status_code, 200, reset_ok.text)
        reset_body = reset_ok.json()
        self.assertEqual(reset_body["status"], "factory_reset_complete")
        self.assertGreaterEqual(reset_body["removed_upload_files"], 1)
        self.assertFalse(reset_body["fx_cache_cleared"])
        self.assertFalse((self._upload_dir / "real_inv.png").exists())

        self._assert_all_business_tables_empty()
        self.assertEqual(self.client.get("/api/clients").json(), [])

        # Confirm fx_rates_cache was preserved by default, and clears when clear_fx_cache=true
        conn = get_connection()
        try:
            fx_cnt = int(conn.execute("SELECT COUNT(*) AS cnt FROM fx_rates_cache").fetchone()["cnt"])
            self.assertGreater(fx_cnt, 0)
        finally:
            conn.close()

        reset_fx = self.client.post(
            "/api/governance/factory-reset",
            headers={"X-Actor-Role": "AUDITOR"},
            json={"confirm": True, "clear_fx_cache": True},
        )
        self.assertEqual(reset_fx.status_code, 200, reset_fx.text)
        self.assertTrue(reset_fx.json()["fx_cache_cleared"])
        conn = get_connection()
        try:
            fx_cnt_after = int(conn.execute("SELECT COUNT(*) AS cnt FROM fx_rates_cache").fetchone()["cnt"])
            self.assertEqual(fx_cnt_after, 0)
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
