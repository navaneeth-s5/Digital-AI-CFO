"""Automated tests for FX intelligence overview, holdings aggregation, Ridge ML predictor, & offline fallback."""

from __future__ import annotations

import math
import os
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from config import FALLBACK_FX_RATES_TO_INR, FOREIGN_CURRENCIES  # noqa: E402
from db import get_connection  # noqa: E402
from main import app  # noqa: E402


class _MockHttpResponse:
    """Minimal httpx.Response stub for deterministic Frankfurter tests."""

    def __init__(self, payload: dict, status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("Mock HTTP error", request=None, response=None)

    def json(self) -> dict:
        return self._payload


def _build_frankfurter_mock_get():
    """Return a deterministic mock for httpx.get serving 90-day range and /latest Frankfurter payloads."""
    end_dt = date.today()
    start_dt = end_dt - timedelta(days=90)
    rates_by_date: dict[str, dict[str, float]] = {}

    cur = start_dt
    idx = 0
    while cur <= end_dt:
        if cur.weekday() < 5:
            day_rates: dict[str, float] = {}
            for ccy in FOREIGN_CURRENCIES:
                inr_per_ccy = FALLBACK_FX_RATES_TO_INR[ccy] * (1.0 + 0.004 * math.sin(idx / 5.0))
                day_rates[ccy] = round(1.0 / inr_per_ccy, 8)
            rates_by_date[cur.isoformat()] = day_rates
            idx += 1
        cur += timedelta(days=1)

    latest_date = max(rates_by_date.keys())
    latest_rates = rates_by_date[latest_date]

    def _mock_get(url: str, **_kwargs):
        if "/latest" in str(url):
            return _MockHttpResponse({"amount": 1.0, "base": "INR", "date": latest_date, "rates": latest_rates})
        return _MockHttpResponse(
            {
                "amount": 1.0,
                "base": "INR",
                "start_date": start_dt.isoformat(),
                "end_date": latest_date,
                "rates": rates_by_date,
            }
        )

    return _mock_get


def _raise_connect_error(*_args, **_kwargs):
    raise httpx.ConnectError("Simulated offline Frankfurter network failure")


class TestFxPrediction(unittest.TestCase):
    """Covers FX-01 through FX-05 plus cross-pair, refresh, and schema compatibility checks."""

    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._prev_db = os.environ.get("SME_CFO_DB_PATH")
        self._prev_llm = os.environ.get("SME_CFO_DISABLE_LIVE_LLM")
        self._prev_seed = os.environ.get("SME_CFO_SEED_DEMO")
        self._prev_header_auth = os.environ.get("SME_CFO_ALLOW_HEADER_AUTH")
        os.environ["SME_CFO_DB_PATH"] = str(Path(self._tmp_dir.name) / "test_fx.db")
        os.environ["SME_CFO_DISABLE_LIVE_LLM"] = "1"
        os.environ["SME_CFO_SEED_DEMO"] = "1"
        os.environ["SME_CFO_ALLOW_HEADER_AUTH"] = "1"
        self._httpx_patcher = patch("services.fx_service.httpx.get", side_effect=_build_frankfurter_mock_get())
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

    def test_fx01_fx_overview_all_supported_currencies(self) -> None:
        """FX-01: GET /api/fx/overview?base=INR returns all 7 foreign currencies with valid rates & 60d percentiles."""
        resp = self.client.get("/api/fx/overview?base=INR&client_id=msme_acme_exports")
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()

        self.assertEqual(data["base_currency"], "INR")
        self.assertEqual(data["data_source"], "FRANKFURTER_ECB")
        self.assertGreaterEqual(data["total_held_value_base"], 0.0)

        rate_currencies = {r["currency"] for r in data["rates"]}
        self.assertEqual(rate_currencies, set(FOREIGN_CURRENCIES))

        for item in data["rates"]:
            self.assertGreater(item["spot_rate"], 0.0)
            self.assertGreaterEqual(item["percentile_60d"], 0.0)
            self.assertLessEqual(item["percentile_60d"], 100.0)
            self.assertLessEqual(item["low_60d"], item["high_60d"])

    def test_fx02_fx_holdings_upsert_and_aggregation(self) -> None:
        """FX-02: Upsert $25k USD, €15k EUR, £4.5k GBP and verify net_exposure_amount aggregation."""
        resp = self.client.post(
            "/api/fx/holdings",
            json={
                "client_id": "msme_acme_exports",
                "items": [
                    {
                        "currency": "USD",
                        "held_amount": 25000.0,
                        "holding_type": "EEFC_OR_TREASURY",
                        "avg_cost_rate_inr": 90.80,
                        "target_conversion_rate": 93.00,
                        "notes": "Verified USD EEFC balance",
                    },
                    {
                        "currency": "EUR",
                        "held_amount": 15000.0,
                        "holding_type": "EEFC_OR_TREASURY",
                        "avg_cost_rate_inr": 99.50,
                        "target_conversion_rate": 102.00,
                    },
                    {
                        "currency": "GBP",
                        "held_amount": 4500.0,
                        "holding_type": "EEFC_OR_TREASURY",
                        "avg_cost_rate_inr": 119.20,
                        "target_conversion_rate": 122.00,
                    },
                ],
            },
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        upsert_data = resp.json()
        self.assertGreater(upsert_data["total_held_value_base"], 0.0)

        ov = self.client.get("/api/fx/overview?base=INR&client_id=msme_acme_exports").json()
        by_ccy = {h["currency"]: h for h in ov["holdings"]}

        self.assertIn("USD", by_ccy)
        self.assertIn("EUR", by_ccy)
        self.assertIn("GBP", by_ccy)
        self.assertEqual(by_ccy["USD"]["held_amount"], 25000.0)
        self.assertEqual(by_ccy["EUR"]["held_amount"], 15000.0)
        self.assertEqual(by_ccy["GBP"]["held_amount"], 4500.0)

        for ccy in ("USD", "EUR", "GBP"):
            h = by_ccy[ccy]
            expected_net = round(h["held_amount"] + h["open_receivables_amount"] - h["open_payables_amount"], 2)
            self.assertAlmostEqual(h["net_exposure_amount"], expected_net, places=2)

        # Seeded invoices give USD AR=4540 and AP=19500 -> net = 25000 + 4540 - 19500 = 10040
        self.assertAlmostEqual(by_ccy["USD"]["open_receivables_amount"], 4540.0, places=2)
        self.assertAlmostEqual(by_ccy["USD"]["open_payables_amount"], 19500.0, places=2)
        self.assertAlmostEqual(by_ccy["USD"]["net_exposure_amount"], 10040.0, places=2)

        # Subsequent upsert updates USD held_amount in place (idempotent composite key)
        upd_resp = self.client.post(
            "/api/fx/holdings",
            json={
                "client_id": "msme_acme_exports",
                "items": [{"currency": "USD", "held_amount": 32000.0, "holding_type": "EEFC_OR_TREASURY"}],
            },
        )
        self.assertEqual(upd_resp.status_code, 200)
        usd_updated = next(h for h in upd_resp.json()["holdings"] if h["currency"] == "USD")
        self.assertEqual(usd_updated["held_amount"], 32000.0)
        self.assertAlmostEqual(usd_updated["net_exposure_amount"], 17040.0, places=2)

    def test_fx03_fx_predict_ridge_trajectory_and_ci(self) -> None:
        """FX-03: GET /api/fx/predict returns 14d Ridge trajectory with CI bands & recommendations."""
        resp = self.client.get("/api/fx/predict?pair=USDINR&amount=25000&horizon=14&intent=SELL_FX&client_id=msme_acme_exports")
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()

        self.assertEqual(data["pair"], "USDINR")
        self.assertEqual(len(data["trajectory"]), 14)
        self.assertIn(data["next_day_prediction"]["direction"], ("UP", "DOWN", "FLAT"))
        self.assertGreaterEqual(len(data["next_day_prediction"]["feature_explanations"]), 1)
        self.assertIn(
            data["best_day_recommendation"]["action"],
            ("CONVERT_NOW", "WAIT_FOR_OPTIMAL_DAY", "TRANCHE_SPLIT_50_50"),
        )
        self.assertEqual(data["model_metadata"]["algorithm"], "RidgeRegression")
        self.assertEqual(data["model_metadata"]["data_source"], "FRANKFURTER_ECB")

        for pt in data["trajectory"]:
            self.assertLessEqual(pt["lower_band"], pt["predicted_rate"])
            self.assertLessEqual(pt["predicted_rate"], pt["upper_band"])

        # Confirm FX_PREDICTION run logged to agent_runs
        conn = get_connection()
        try:
            run_row = conn.execute(
                "SELECT agent_type, model_name FROM agent_runs WHERE agent_type = 'FX_PREDICTION' ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
            self.assertIsNotNone(run_row)
            self.assertEqual(run_row["agent_type"], "FX_PREDICTION")
        finally:
            conn.close()

        # Also validate BUY_FX intent and invalid pair error envelope
        buy_resp = self.client.get("/api/fx/predict?pair=USDINR&amount=25000&horizon=14&intent=BUY_FX")
        self.assertEqual(buy_resp.status_code, 200)
        bad_resp = self.client.get("/api/fx/predict?pair=USDUSD&amount=1000&horizon=14")
        self.assertEqual(bad_resp.status_code, 400)
        self.assertEqual(bad_resp.json()["error"]["code"], "INVALID_FX_PAIR")

    def test_fx04_fx_session_advisory_ist_utc(self) -> None:
        """FX-04: Session advisory contains all 4 IST/UTC windows and positive spread savings."""
        resp = self.client.get("/api/fx/predict?pair=USDINR&amount=25000&horizon=14&intent=SELL_FX&client_id=msme_acme_exports")
        self.assertEqual(resp.status_code, 200, resp.text)
        adv = resp.json()["session_advisory"]

        self.assertGreater(adv["estimated_spread_savings_bps"], 0.0)
        self.assertGreater(adv["estimated_spread_savings_amount"], 0.0)
        self.assertEqual(adv["recommended_window_id"], "INDIA_ONSHORE_CORE")

        windows = {w["window_id"]: w for w in adv["windows"]}
        self.assertEqual(
            set(windows.keys()),
            {"INDIA_ONSHORE_CORE", "LDN_NY_OVERLAP", "APAC_MORNING", "OFF_HOURS_WEEKEND"},
        )
        self.assertIn("09:30", windows["INDIA_ONSHORE_CORE"]["ist_range"])
        self.assertIn("16:30", windows["INDIA_ONSHORE_CORE"]["ist_range"])
        self.assertIn("18:30", windows["LDN_NY_OVERLAP"]["ist_range"])
        self.assertIn("22:30", windows["LDN_NY_OVERLAP"]["ist_range"])

        # Cross pair recommends LDN_NY_OVERLAP
        eurusd_adv = self.client.get("/api/fx/predict?pair=EURUSD&amount=10000&horizon=14").json()["session_advisory"]
        self.assertEqual(eurusd_adv["recommended_window_id"], "LDN_NY_OVERLAP")

    def test_fx05_fx_offline_fallback_and_cross_pair(self) -> None:
        """FX-05: Cold cache + httpx.ConnectError cleanly falls back to FALLBACK_SYNTHETIC for EURUSD."""
        self._client_cm.__exit__(None, None, None)
        self._httpx_patcher.stop()

        with tempfile.TemporaryDirectory() as cold_dir:
            os.environ["SME_CFO_DB_PATH"] = str(Path(cold_dir) / "cold_fx.db")
            with patch("services.fx_service.httpx.get", side_effect=_raise_connect_error):
                with TestClient(app) as cold_client:
                    resp = cold_client.get("/api/fx/predict?pair=EURUSD&amount=10000&horizon=14")
                    self.assertEqual(resp.status_code, 200, resp.text)
                    data = resp.json()
                    self.assertEqual(data["pair"], "EURUSD")
                    self.assertEqual(data["model_metadata"]["data_source"], "FALLBACK_SYNTHETIC")
                    self.assertEqual(len(data["trajectory"]), 14)
                    self.assertGreater(data["spot_rate"], 0.8)
                    self.assertLess(data["spot_rate"], 1.4)

        # Re-open primary fixture resources cleanly for tearDown
        os.environ["SME_CFO_DB_PATH"] = str(Path(self._tmp_dir.name) / "test_fx.db")
        self._httpx_patcher = patch("services.fx_service.httpx.get", side_effect=_build_frankfurter_mock_get())
        self._httpx_patcher.start()
        self._client_cm = TestClient(app)
        self.client = self._client_cm.__enter__()

    def test_cross_pair_derived_and_refresh_endpoint(self) -> None:
        """Cross-pair EURUSD with mocked ECB quotes yields DERIVED_CROSS and /refresh succeeds."""
        cross_resp = self.client.get("/api/fx/predict?pair=EURUSD&amount=10000&horizon=7")
        self.assertEqual(cross_resp.status_code, 200, cross_resp.text)
        cross_data = cross_resp.json()
        self.assertEqual(cross_data["model_metadata"]["data_source"], "DERIVED_CROSS")
        self.assertEqual(len(cross_data["trajectory"]), 7)
        self.assertGreater(cross_data["spot_rate"], 0.8)
        self.assertLess(cross_data["spot_rate"], 1.4)

        refresh_resp = self.client.post("/api/fx/refresh?base=INR")
        self.assertEqual(refresh_resp.status_code, 200, refresh_resp.text)
        ref_data = refresh_resp.json()
        self.assertEqual(ref_data["data_source"], "FRANKFURTER_ECB")
        self.assertGreater(ref_data["synced_dates_count"], 40)

    def test_frankfurter_live_schema_or_graceful_offline(self) -> None:
        """Verify live Frankfurter latest schema if reachable; never fail if CI is offline."""
        try:
            r = httpx.get(
                "https://api.frankfurter.dev/v1/latest",
                params={"base": "INR", "symbols": ",".join(FOREIGN_CURRENCIES)},
                timeout=3.0,
            )
            r.raise_for_status()
            payload = r.json()
            self.assertEqual(payload.get("base"), "INR")
            self.assertIsInstance(payload.get("rates"), dict)
            for ccy in FOREIGN_CURRENCIES:
                self.assertIn(ccy, payload["rates"])
                self.assertGreater(float(payload["rates"][ccy]), 0.0)
        except httpx.HTTPError:
            # Offline CI environment: verify fallback guarantees valid synthetic overview
            ov = self.client.get("/api/fx/overview?base=INR").json()
            self.assertEqual(len(ov["rates"]), len(FOREIGN_CURRENCIES))


if __name__ == "__main__":
    unittest.main()
