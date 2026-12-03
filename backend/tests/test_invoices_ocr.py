"""Automated real-OCR integration tests over sample_data/client_invoices/ and invoice lifecycle."""

from __future__ import annotations

import io
import os
import sys
import tempfile
import unittest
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
    """Avoid network latency during invoice OCR tests."""
    raise httpx.ConnectError("Offline test environment")


class TestInvoicesOcr(unittest.TestCase):
    """Covers INV-01 through INV-04 plus image upload & out-of-bounds page guard."""

    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp_dir = tempfile.TemporaryDirectory()
        cls._prev_db = os.environ.get("SME_CFO_DB_PATH")
        cls._prev_llm = os.environ.get("SME_CFO_DISABLE_LIVE_LLM")
        cls._prev_seed = os.environ.get("SME_CFO_SEED_DEMO")
        cls._prev_header_auth = os.environ.get("SME_CFO_ALLOW_HEADER_AUTH")
        os.environ["SME_CFO_DB_PATH"] = str(Path(cls._tmp_dir.name) / "test_invoices.db")
        os.environ["SME_CFO_DISABLE_LIVE_LLM"] = "1"
        os.environ["SME_CFO_SEED_DEMO"] = "1"
        os.environ["SME_CFO_ALLOW_HEADER_AUTH"] = "1"
        cls._httpx_patcher = patch("services.fx_service.httpx.get", side_effect=_mock_fx_offline)
        cls._httpx_patcher.start()
        cls._upload_dir = Path(cls._tmp_dir.name) / "uploads"
        cls._upload_dir_patcher = patch("services.ocr_service.UPLOADED_INVOICES_DIR", cls._upload_dir)
        cls._upload_dir_patcher.start()
        cls._client_cm = TestClient(app)
        cls.client = cls._client_cm.__enter__()
        cls._ingested_payload: dict | None = None

    @classmethod
    def tearDownClass(cls) -> None:
        cls._client_cm.__exit__(None, None, None)
        cls._upload_dir_patcher.stop()
        cls._httpx_patcher.stop()
        if cls._prev_db is None:
            os.environ.pop("SME_CFO_DB_PATH", None)
        else:
            os.environ["SME_CFO_DB_PATH"] = cls._prev_db
        if cls._prev_header_auth is None:
            os.environ.pop("SME_CFO_ALLOW_HEADER_AUTH", None)
        else:
            os.environ["SME_CFO_ALLOW_HEADER_AUTH"] = cls._prev_header_auth
        if cls._prev_llm is None:
            os.environ.pop("SME_CFO_DISABLE_LIVE_LLM", None)
        else:
            os.environ["SME_CFO_DISABLE_LIVE_LLM"] = cls._prev_llm
        if cls._prev_seed is None:
            os.environ.pop("SME_CFO_SEED_DEMO", None)
        else:
            os.environ["SME_CFO_SEED_DEMO"] = cls._prev_seed
        cls._tmp_dir.cleanup()

    @classmethod
    def _ensure_ingested(cls) -> dict:
        if cls._ingested_payload is None:
            resp = cls.client.post("/api/invoices/ingest-samples", json={"client_id": "msme_acme_exports"})
            assert resp.status_code == 200, resp.text
            cls._ingested_payload = resp.json()
        return cls._ingested_payload

    def test_inv01_ingest_all_seven_real_sample_pdfs(self) -> None:
        """INV-01: POST /api/invoices/ingest-samples extracts all 7 real PDFs and persists to SQLite."""
        data = self._ensure_ingested()
        self.assertEqual(data["processed_count"], 7)
        self.assertEqual(data["skipped_existing_count"], 0)
        self.assertEqual(len(data["invoices"]), 7)

        for inv in data["invoices"]:
            self.assertIn(inv["ocr_engine"], ("RAPIDOCR", "PYTESSERACT"))
            self.assertGreater(inv["ocr_confidence"], 0.0)

        conn = get_connection()
        try:
            cnt_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM invoices WHERE client_id = 'msme_acme_exports' AND source_filename IS NOT NULL"
            ).fetchone()
            self.assertEqual(int(cnt_row["cnt"]), 7)

            runs_row = conn.execute(
                "SELECT COUNT(*) AS cnt FROM agent_runs WHERE client_id = 'msme_acme_exports' AND agent_type = 'INVOICE_OCR'"
            ).fetchone()
            self.assertGreaterEqual(int(runs_row["cnt"]), 7)
        finally:
            conn.close()

    def test_inv02_real_invoice_classification_currencies_and_dates(self) -> None:
        """INV-02: Verify doc_type, currency, Buddhist Era conversion, credit signs, and page counts."""
        self._ensure_ingested()
        list_resp = self.client.get("/api/invoices?client_id=msme_acme_exports")
        self.assertEqual(list_resp.status_code, 200)
        by_file = {
            inv["source_filename"]: inv
            for inv in list_resp.json()["invoices"]
            if inv.get("source_filename")
        }
        self.assertEqual(len(by_file), 7)

        uk = by_file["2030_1262031.pdf"]
        self.assertEqual(uk["doc_type"], "PO_INVOICE")
        self.assertEqual(uk["currency"], "GBP")
        self.assertAlmostEqual(uk["gross_amount"], 184.98, delta=0.1)
        self.assertEqual(uk["issue_date"], "2026-07-03")

        nonpo1 = by_file["APAC NONPO.pdf"]
        self.assertEqual(nonpo1["doc_type"], "NON_PO_INVOICE")
        self.assertEqual(nonpo1["currency"], "PHP")
        self.assertEqual(nonpo1["page_count"], 8)
        self.assertGreater(nonpo1["gross_amount"], 0.0)

        nonpo2 = by_file["APAC NonPO2.pdf"]
        self.assertEqual(nonpo2["doc_type"], "NON_PO_INVOICE")
        self.assertEqual(nonpo2["currency"], "PHP")
        self.assertEqual(nonpo2["page_count"], 12)
        self.assertGreater(nonpo2["gross_amount"], 0.0)

        po1 = by_file["APAC PO.pdf"]
        self.assertEqual(po1["doc_type"], "PO_INVOICE")
        self.assertEqual(po1["currency"], "THB")
        self.assertEqual(po1["issue_date"], "2026-08-25")
        self.assertAlmostEqual(po1["gross_amount"], 49651.21, delta=1.0)

        po2 = by_file["APAC PO2.pdf"]
        self.assertEqual(po2["doc_type"], "DEBIT_NOTE")
        self.assertEqual(po2["currency"], "THB")
        self.assertEqual(po2["issue_date"], "2026-08-25")
        self.assertGreater(po2["gross_amount"], 0.0)

        cr1 = by_file["CR NOTE 9481190362.pdf"]
        self.assertEqual(cr1["doc_type"], "CREDIT_NOTE")
        self.assertEqual(cr1["currency"], "USD")
        self.assertAlmostEqual(cr1["gross_amount"], 311.40, delta=0.1)
        self.assertLess(cr1["signed_amount"], 0.0)

        cr2 = by_file["CR NOTE B450366.pdf"]
        self.assertEqual(cr2["doc_type"], "CREDIT_NOTE")
        self.assertEqual(cr2["currency"], "USD")
        self.assertAlmostEqual(cr2["gross_amount"], 1319.56, delta=0.1)
        self.assertLess(cr2["signed_amount"], 0.0)

    def test_inv03_ingest_samples_idempotency(self) -> None:
        """INV-03: Second ingest-samples call skips all 7 existing files without duplicating DB rows."""
        self._ensure_ingested()
        conn = get_connection()
        try:
            before_cnt = int(conn.execute("SELECT COUNT(*) AS cnt FROM invoices").fetchone()["cnt"])
        finally:
            conn.close()

        second_resp = self.client.post("/api/invoices/ingest-samples", json={"client_id": "msme_acme_exports"})
        self.assertEqual(second_resp.status_code, 200, second_resp.text)
        data = second_resp.json()
        self.assertEqual(data["processed_count"], 0)
        self.assertEqual(data["skipped_existing_count"], 7)
        self.assertEqual(len(data["invoices"]), 0)

        conn = get_connection()
        try:
            after_cnt = int(conn.execute("SELECT COUNT(*) AS cnt FROM invoices").fetchone()["cnt"])
        finally:
            conn.close()
        self.assertEqual(after_cnt, before_cnt)

    def test_inv04_invoice_human_review_and_reconcile(self) -> None:
        """INV-04: Render PNG page, PATCH human review, and reconcile invoice against transaction."""
        self._ensure_ingested()
        inv_list = self.client.get("/api/invoices?client_id=msme_acme_exports").json()["invoices"]
        uk_inv = next(inv for inv in inv_list if inv.get("source_filename") == "2030_1262031.pdf")
        inv_id = uk_inv["id"]

        # 1. Page rendering returns PNG bytes
        png_resp = self.client.get(f"/api/invoices/{inv_id}/page/1?client_id=msme_acme_exports")
        self.assertEqual(png_resp.status_code, 200)
        self.assertEqual(png_resp.headers["content-type"], "image/png")
        self.assertTrue(png_resp.content.startswith(b"\x89PNG\r\n\x1a\n"))

        oob_resp = self.client.get(f"/api/invoices/{inv_id}/page/99?client_id=msme_acme_exports")
        self.assertEqual(oob_resp.status_code, 400)
        self.assertEqual(oob_resp.json()["error"]["code"], "INVALID_PAGE_NUMBER")

        # 2. Human review edit sets human_reviewed == True
        patch_resp = self.client.patch(
            f"/api/invoices/{inv_id}?client_id=msme_acme_exports",
            json={"counterparty_name": "Screwfix Direct Ltd (Verified)", "human_reviewed": True},
        )
        self.assertEqual(patch_resp.status_code, 200, patch_resp.text)
        patched = patch_resp.json()
        self.assertTrue(patched["human_reviewed"])
        self.assertEqual(patched["counterparty_name"], "Screwfix Direct Ltd (Verified)")

        # 3. Create matching GBP payment and reconcile
        txn_resp = self.client.post(
            "/api/transactions/manual",
            json={
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "entries": [
                    {
                        "txn_date": "2026-12-01",
                        "description": "CARD PMT-SCREWFIX DIRECT UK",
                        "counterparty": "Screwfix Direct Ltd",
                        "reference_no": uk_inv["invoice_number"],
                        "direction": "debit",
                        "amount": uk_inv["gross_amount"],
                        "currency": "GBP",
                        "category": "SUPPLIER_PAYMENT",
                    }
                ],
            },
        )
        self.assertEqual(txn_resp.status_code, 201, txn_resp.text)
        txn_id = txn_resp.json()["transactions"][0]["id"]

        rec_resp = self.client.post(
            f"/api/invoices/{inv_id}/reconcile",
            json={"client_id": "msme_acme_exports", "transaction_id": txn_id},
        )
        self.assertEqual(rec_resp.status_code, 200, rec_resp.text)
        rec_data = rec_resp.json()
        self.assertEqual(rec_data["invoice"]["status"], "PAID")
        self.assertEqual(rec_data["invoice"]["reconciled_txn_id"], txn_id)
        self.assertEqual(rec_data["transaction"]["reconciliation_status"], "MATCHED")
        self.assertEqual(rec_data["transaction"]["matched_invoice_id"], inv_id)

        conn = get_connection()
        try:
            db_inv = conn.execute("SELECT human_reviewed, status FROM invoices WHERE id = ?", (inv_id,)).fetchone()
            db_txn = conn.execute(
                "SELECT reconciliation_status, matched_invoice_id FROM bank_transactions WHERE id = ?",
                (txn_id,),
            ).fetchone()
            audits = conn.execute(
                "SELECT action FROM audit_logs WHERE resource_id = ? AND outcome = 'SUCCESS'",
                (inv_id,),
            ).fetchall()
            actions = {a["action"] for a in audits}

            self.assertEqual(db_inv["human_reviewed"], 1)
            self.assertEqual(db_inv["status"], "PAID")
            self.assertEqual(db_txn["reconciliation_status"], "MATCHED")
            self.assertEqual(db_txn["matched_invoice_id"], inv_id)
            self.assertIn("INVOICE_REVIEW_UPDATE", actions)
            self.assertIn("INVOICE_RECONCILE", actions)
        finally:
            conn.close()

    def test_upload_png_invoice_ocr(self) -> None:
        """POST /api/invoices/upload handles synthetic PNG invoice upload with OCR extraction."""
        img = Image.new("RGB", (900, 500), "white")
        draw = ImageDraw.Draw(img)
        try:
            font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 22)
        except OSError:
            font = ImageFont.load_default()
        draw.text((40, 30), "TAX INVOICE", fill="black", font=font)
        draw.text((40, 80), "Invoice Number: INV-PNG-9901", fill="black", font=font)
        draw.text((40, 120), "Invoice Date: 15/11/2026", fill="black", font=font)
        draw.text((40, 160), "Currency: USD", fill="black", font=font)
        draw.text((40, 210), "Subtotal: 1200.00", fill="black", font=font)
        draw.text((40, 250), "Total Due: $1200.00", fill="black", font=font)

        buf = io.BytesIO()
        img.save(buf, format="PNG")
        resp = self.client.post(
            "/api/invoices/upload",
            files={"file": ("synthetic_upload.png", buf.getvalue(), "image/png")},
            data={"client_id": "msme_acme_exports", "direction_hint": "RECEIVABLE"},
        )
        self.assertEqual(resp.status_code, 201, resp.text)
        body = resp.json()
        self.assertEqual(body["direction"], "RECEIVABLE")
        self.assertEqual(body["currency"], "USD")
        self.assertGreater(body["gross_amount"], 0.0)


if __name__ == "__main__":
    unittest.main()
