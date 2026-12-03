"""Automated tests for cash-flow forecast, cockpit summary, AR/AP ageing, insights, & assistant."""

from __future__ import annotations

import os
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from db import get_connection  # noqa: E402
from main import app  # noqa: E402
from services.llm_service import probe_ollama_status  # noqa: E402


def _mock_fx_offline(*_args, **_kwargs):
    raise httpx.ConnectError("Offline test environment")


class _MockOllamaResponse:
    def __init__(self, payload: dict) -> None:
        self._payload = payload

    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict:
        return self._payload


class TestForecastAndCockpit(unittest.TestCase):
    """Covers FC-01 through FC-03 plus /api/assistant/query and /api/health."""

    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._prev_db = os.environ.get("SME_CFO_DB_PATH")
        self._prev_llm = os.environ.get("SME_CFO_DISABLE_LIVE_LLM")
        self._prev_seed = os.environ.get("SME_CFO_SEED_DEMO")
        self._prev_header_auth = os.environ.get("SME_CFO_ALLOW_HEADER_AUTH")
        os.environ["SME_CFO_DB_PATH"] = str(Path(self._tmp_dir.name) / "test_fc.db")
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

    def test_fc01_cashflow_forecast_30d_and_180d(self) -> None:
        """FC-01: 30d & 180d forecasts return exact points, valid CI bands, assumptions, & agent_runs."""
        for horizon in (30, 180):
            resp = self.client.get(f"/api/forecast/cashflow?client_id=msme_acme_exports&horizon={horizon}")
            self.assertEqual(resp.status_code, 200, resp.text)
            data = resp.json()

            self.assertEqual(data["horizon_days"], horizon)
            self.assertEqual(len(data["points"]), horizon)
            self.assertGreaterEqual(len(data["assumptions"]), 2)
            self.assertGreaterEqual(len(data["what_if_levers"]), 2)

            for pt in data["points"]:
                self.assertLessEqual(pt["lower_band_inr"], pt["projected_balance_inr"])
                self.assertLessEqual(pt["projected_balance_inr"], pt["upper_band_inr"])

        # Stress vs Optimistic scenario check
        stress = self.client.get("/api/forecast/cashflow?client_id=msme_acme_exports&horizon=30&scenario=STRESS").json()
        opt = self.client.get("/api/forecast/cashflow?client_id=msme_acme_exports&horizon=30&scenario=OPTIMISTIC").json()
        self.assertLessEqual(stress["min_projected_balance_inr"], opt["min_projected_balance_inr"])

        conn = get_connection()
        try:
            runs = conn.execute(
                "SELECT agent_type FROM agent_runs WHERE client_id = 'msme_acme_exports' AND agent_type = 'CASHFLOW_FORECAST'"
            ).fetchall()
            self.assertGreaterEqual(len(runs), 4)
        finally:
            conn.close()

    def test_fc02_cockpit_and_arap_ageing_consistency(self) -> None:
        """FC-02: Cockpit cash total matches accounts INR sum; AR/AP ageing buckets sum exactly."""
        cockpit_resp = self.client.get("/api/cockpit/summary?client_id=msme_acme_exports")
        ageing_resp = self.client.get("/api/ar-ap/ageing?client_id=msme_acme_exports")
        accts_resp = self.client.get("/api/accounts?client_id=msme_acme_exports")

        self.assertEqual(cockpit_resp.status_code, 200, cockpit_resp.text)
        self.assertEqual(ageing_resp.status_code, 200, ageing_resp.text)
        self.assertEqual(accts_resp.status_code, 200, accts_resp.text)

        cockpit = cockpit_resp.json()
        ageing = ageing_resp.json()
        accounts = accts_resp.json()

        ar = ageing["receivables_buckets"]
        ap = ageing["payables_buckets"]
        ar_sum = round(ar["current_0_30"] + ar["days_31_60"] + ar["days_61_90"] + ar["days_90_plus"], 2)
        ap_sum = round(ap["current_0_30"] + ap["days_31_60"] + ap["days_61_90"] + ap["days_90_plus"], 2)
        self.assertAlmostEqual(ar_sum, ar["total"], places=2)
        self.assertAlmostEqual(ap_sum, ap["total"], places=2)

        self.assertAlmostEqual(cockpit["open_receivables_inr"], ar["total"], places=2)
        self.assertAlmostEqual(cockpit["open_payables_inr"], ap["total"], places=2)

        expected_cash = round(sum(float(a["balance_inr"]) for a in accounts), 2)
        self.assertAlmostEqual(cockpit["total_cash_balance_inr"], expected_cash, places=2)
        self.assertEqual(len(cockpit["accounts"]), len(accounts))

    def test_fc03_business_insights_anomaly_detection(self) -> None:
        """FC-03: Business insights returns margins, cost drivers, & flags Z-score > 2.2 anomalies."""
        resp = self.client.get("/api/insights/business?client_id=msme_acme_exports&days=90")
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()

        self.assertIsInstance(data["operating_margin_pct"], float)
        self.assertGreater(data["revenue_total_inr"], 0.0)
        self.assertGreater(data["expense_total_inr"], 0.0)
        self.assertGreaterEqual(len(data["top_cost_drivers"]), 1)
        self.assertGreaterEqual(len(data["anomalies"]), 2)

        for anom in data["anomalies"]:
            self.assertGreater(anom["z_score"], 2.2)
            self.assertTrue(len(anom["explanation"]) > 10)
            self.assertIn("median", anom["explanation"].lower())

        # Also seed a brand-new imported spend anomaly and confirm immediate detection
        self.client.post(
            "/api/transactions/manual",
            json={
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "entries": [
                    {
                        "txn_date": date.today().isoformat(),
                        "description": "RTGS DR-SUDDEN CHARTER FREIGHT SPIKE",
                        "direction": "debit",
                        "amount": 650000.0,
                        "currency": "INR",
                        "category": "LOGISTICS_FREIGHT",
                    }
                ],
            },
        )
        updated = self.client.get("/api/insights/business?client_id=msme_acme_exports&days=90").json()
        descs = [a["description"] for a in updated["anomalies"]]
        self.assertIn("RTGS DR-SUDDEN CHARTER FREIGHT SPIKE", descs)

    def test_assistant_query_and_ollama_fallback(self) -> None:
        """Assistant query returns grounded answer, citations, and model_used across disabled/mocked/offline Ollama."""
        # 1. Deterministic fallback with SME_CFO_DISABLE_LIVE_LLM=1
        resp = self.client.post(
            "/api/assistant/query",
            json={
                "client_id": "msme_acme_exports",
                "question": "What is our 30-day cash gap, open receivables, and USDINR conversion advice?",
                "mode": "MSME",
                "use_llm": True,
            },
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()
        self.assertEqual(data["model_used"], "deterministic-cfo-engine")
        self.assertGreaterEqual(len(data["citations"]), 2)
        self.assertIn("total_cash_balance_inr", data["data_points_used"])
        self.assertTrue(len(data["answer"]) > 20)
        self.assertTrue(data["agent_run_id"].startswith("run_"))

        # 2. Live LLM enabled + mocked Ollama chat + timeout fallback
        os.environ["SME_CFO_DISABLE_LIVE_LLM"] = "0"
        try:
            def _mock_ollama_get(url: str, **_kwargs):
                if "/api/tags" in str(url):
                    return _MockOllamaResponse({"models": [{"name": "qwen2.5:7b"}]})
                raise httpx.ConnectError("mock offline")

            def _mock_ollama_post(url: str, **_kwargs):
                if "/api/chat" in str(url):
                    return _MockOllamaResponse({"message": {"content": "- Grounded bullet from Ollama."}})
                raise httpx.ConnectError("mock offline")

            with (
                patch("services.llm_service.httpx.get", side_effect=_mock_ollama_get),
                patch("services.llm_service.httpx.post", side_effect=_mock_ollama_post),
            ):
                ollama_resp = self.client.post(
                    "/api/assistant/query",
                    json={
                        "client_id": "msme_acme_exports",
                        "question": "Summarize liquidity health.",
                        "mode": "MSME",
                        "use_llm": True,
                    },
                )
                self.assertEqual(ollama_resp.status_code, 200, ollama_resp.text)
                self.assertEqual(ollama_resp.json()["model_used"], "ollama/qwen2.5:7b")
                self.assertIn("Grounded bullet from Ollama", ollama_resp.json()["answer"])

            # Ollama unreachable -> clean deterministic fallback with zero 500 error
            with patch("services.llm_service.httpx.get", side_effect=httpx.ConnectError("Ollama down")):
                fb_resp = self.client.post(
                    "/api/assistant/query",
                    json={
                        "client_id": "msme_acme_exports",
                        "question": "Check anomalies and cash runway.",
                        "mode": "MSME",
                        "use_llm": True,
                    },
                )
                self.assertEqual(fb_resp.status_code, 200, fb_resp.text)
                self.assertEqual(fb_resp.json()["model_used"], "deterministic-cfo-engine")

            # Optional fast live Ollama probe (never fails if local daemon is stopped)
            live_status = probe_ollama_status(timeout=0.8)
            self.assertEqual(live_status["mode"], "LOCAL_OLLAMA")
            self.assertIn("available", live_status)
        finally:
            os.environ["SME_CFO_DISABLE_LIVE_LLM"] = "1"

        health_resp = self.client.get("/api/health")
        self.assertEqual(health_resp.status_code, 200)
        self.assertEqual(health_resp.json()["status"], "ok")


if __name__ == "__main__":
    unittest.main()
