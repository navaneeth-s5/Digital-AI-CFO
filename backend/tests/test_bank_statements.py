"""Automated tests for Universal Bank Statement Importer ("Add Everything"), manual ledger, & auto-reconcile."""

from __future__ import annotations

import io
import json
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
import openpyxl
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from db import get_connection  # noqa: E402
from main import app  # noqa: E402


def _mock_fx_offline(*_args, **_kwargs):
    """Force deterministic FX fallback so statement tests never block on network."""
    raise httpx.ConnectError("Offline test environment")


def _build_synthetic_pdf_statement_bytes() -> bytes:
    """Render a clean tabular bank statement as an image-based PDF (0 embedded text chars)."""
    img = Image.new("RGB", (1400, 700), "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 22)
        bold = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 24)
    except OSError:
        font = ImageFont.load_default()
        bold = font

    draw.text((40, 30), "HDFC BANK LTD - STATEMENT OF ACCOUNT", fill="black", font=bold)
    draw.text((40, 70), "Account: XXXX4821   Currency: INR", fill="black", font=font)

    cols_x = [40, 220, 740, 960, 1170]
    headers = ["Txn Date", "Narration", "Debit", "Credit", "Balance"]
    for x, hdr in zip(cols_x, headers):
        draw.text((x, 140), hdr, fill="black", font=bold)
    draw.line([(40, 178), (1350, 178)], fill="black", width=2)

    rows = [
        ("2026-11-10", "NEFT CR-DECCAN CROP CARE", "", "250000.00", "1500000.00"),
        ("2026-11-12", "RTGS DR-CHEMIESYNTH SUPPLIER", "120000.00", "", "1380000.00"),
        ("2026-11-15", "NEFT DR-BLUEDART AIR CARGO", "45000.00", "", "1335000.00"),
    ]
    y = 205
    for row in rows:
        for x, val in zip(cols_x, row):
            if val:
                draw.text((x, y), val, fill="black", font=font)
        y += 70

    buf = io.BytesIO()
    img.save(buf, format="PDF", resolution=100.0)
    return buf.getvalue()


class TestBankStatements(unittest.TestCase):
    """Covers BS-01 through BS-06 plus auto-reconciliation."""

    def setUp(self) -> None:
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._prev_db = os.environ.get("SME_CFO_DB_PATH")
        self._prev_llm = os.environ.get("SME_CFO_DISABLE_LIVE_LLM")
        self._prev_seed = os.environ.get("SME_CFO_SEED_DEMO")
        self._prev_header_auth = os.environ.get("SME_CFO_ALLOW_HEADER_AUTH")
        os.environ["SME_CFO_DB_PATH"] = str(Path(self._tmp_dir.name) / "test_bs.db")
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

    def test_bs01_parse_csv_with_preamble_and_extra_columns(self) -> None:
        """BS-01: CSV with 5 preamble rows, summary row, and 4 extra columns preserves 100% of data."""
        csv_content = "\n".join(
            [
                "HDFC BANK CORPORATE NETBANKING",
                "Customer: Acme Agro Exports Pvt Ltd",
                "Account Number: 0060200004821",
                "Statement Period: 01/11/2026 - 30/11/2026",
                "Generated On: 01/12/2026 10:15 IST",
                "Txn Date,Narration,Ref No,Debit,Credit,Balance,UTR_Number,Branch_Code,Cost_Center,Custom_Note",
                "01/11/2026,Opening Balance,,,,,1250000.00,OPEN-BAL-00,MUM-FORT-04,TREASURY,Period opening snapshot",
                "05/11/2026,NEFT CR-SAHYADRI AGRO EXPORTS,REF1001,,310000.00,1560000.00,UTR9911001,MUM-FORT-04,DOM-WEST,Advance lot 1",
                "09/11/2026,RTGS DR-CHEMIESYNTH INTERMEDIATE,REF1002,145000.00,,1415000.00,UTR9911002,PUNE-MIDC,PROCUREMENT,Raw material PO-71",
                "14/11/2026,NEFT DR-MAERSK OCEAN FREIGHT,REF1003,82500.00,,1332500.00,UTR9911003,JNPT-NHAVA,LOGISTICS-EXP,Container bill",
            ]
        )

        resp = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("hdfc_preamble.csv", csv_content.encode("utf-8"), "text/csv")},
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        body = resp.json()

        self.assertEqual(body["file_format"], "CSV")
        for col in ("UTR_Number", "Branch_Code", "Cost_Center", "Custom_Note"):
            self.assertIn(col, body["detected_columns"])
        self.assertEqual(body["total_rows_parsed"], 4)
        self.assertEqual(len(body["rows"]), 4)

        summary_rows = [r for r in body["rows"] if r["row_kind"] == "SUMMARY"]
        self.assertEqual(len(summary_rows), 1)
        self.assertEqual(summary_rows[0]["description"], "Opening Balance")
        self.assertFalse(summary_rows[0]["selected"])

        for row in body["rows"]:
            extra = row["raw_extra_columns"]
            for col in ("UTR_Number", "Branch_Code", "Cost_Center", "Custom_Note"):
                self.assertIn(col, extra)
                self.assertIsNotNone(extra[col])

        tx_rows = [r for r in body["rows"] if r["row_kind"] == "TRANSACTION"]
        self.assertEqual(len(tx_rows), 3)
        self.assertEqual(tx_rows[0]["txn_date"], "2026-11-05")
        self.assertEqual(tx_rows[0]["direction"], "credit")
        self.assertEqual(tx_rows[0]["amount"], 310000.0)
        self.assertEqual(tx_rows[0]["raw_extra_columns"]["Custom_Note"], "Advance lot 1")
        self.assertEqual(tx_rows[1]["direction"], "debit")
        self.assertEqual(tx_rows[1]["amount"], 145000.0)

    def test_bs02_parse_tsv_and_xlsx(self) -> None:
        """BS-02: Parse TSV and multi-column XLSX statements with normalized dates, directions, and extra cols."""
        tsv_content = "\n".join(
            [
                "Txn Date\tParticulars\tAmount\tDr/Cr\tCurrency\tCost_Center\tCustom_Note",
                "2026-11-18\tSWIFT EXPORT CR-UPL EUROPE\t4200.00\tCR\tUSD\tEXPORT-EU\tInv batch Q4",
                "19/11/2026\tUPI DR-INDUS PACKAGING\t52000.00\tDR\tINR\tPACKAGING\t5-ply boxes",
            ]
        )
        tsv_resp = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("statement.tsv", tsv_content.encode("utf-8"), "text/tab-separated-values")},
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(tsv_resp.status_code, 200, tsv_resp.text)
        tsv_data = tsv_resp.json()
        self.assertEqual(tsv_data["file_format"], "TSV")
        self.assertEqual(tsv_data["total_rows_parsed"], 2)
        self.assertEqual(tsv_data["rows"][0]["txn_date"], "2026-11-18")
        self.assertEqual(tsv_data["rows"][0]["direction"], "credit")
        self.assertEqual(tsv_data["rows"][0]["currency"], "USD")
        self.assertEqual(tsv_data["rows"][0]["raw_extra_columns"]["Cost_Center"], "EXPORT-EU")
        self.assertEqual(tsv_data["rows"][1]["txn_date"], "2026-11-19")
        self.assertEqual(tsv_data["rows"][1]["direction"], "debit")
        self.assertEqual(tsv_data["rows"][1]["raw_extra_columns"]["Custom_Note"], "5-ply boxes")

        # Build a real XLSX workbook with 2 preamble rows + headers + 2 transactions
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "BankStatement"
        ws.append(["ICICI Bank Statement"])
        ws.append(["Client: Acme Agro Exports"])
        ws.append(["Txn Date", "Narration", "Debit", "Credit", "Balance", "UTR_Number", "Branch_Code", "Custom_Note"])
        ws.append(["2026-11-20", "NEFT CR-KAVERI AGRI", None, 175000.0, 1425000.0, "UTR_XLSX_01", "MUM-01", "Kaveri advance"])
        ws.append(["21/11/2026", "RTGS DR-GUJARAT SOLVENTS", 64000.0, None, 1361000.0, "UTR_XLSX_02", "PUN-02", "Solvent drum lot"])

        xlsx_buf = io.BytesIO()
        wb.save(xlsx_buf)
        wb.close()

        xlsx_resp = self.client.post(
            "/api/bank-statements/parse",
            files={
                "file": (
                    "icici_multi.xlsx",
                    xlsx_buf.getvalue(),
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                )
            },
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(xlsx_resp.status_code, 200, xlsx_resp.text)
        xlsx_data = xlsx_resp.json()
        self.assertEqual(xlsx_data["file_format"], "XLSX")
        self.assertEqual(xlsx_data["total_rows_parsed"], 2)
        for r in xlsx_data["rows"]:
            self.assertRegex(r["txn_date"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertGreater(r["amount"], 0)
            self.assertIn(r["direction"], ("credit", "debit"))
            self.assertIn("UTR_Number", r["raw_extra_columns"])
            self.assertIn("Custom_Note", r["raw_extra_columns"])
        self.assertEqual(xlsx_data["rows"][0]["direction"], "credit")
        self.assertEqual(xlsx_data["rows"][1]["direction"], "debit")
        self.assertEqual(xlsx_data["rows"][1]["txn_date"], "2026-11-21")

    def test_bs03_parse_pdf_statement_ocr(self) -> None:
        """BS-03: Synthetic image-based PDF bank statement extracts rows via PDF_OCR."""
        pdf_bytes = _build_synthetic_pdf_statement_bytes()
        resp = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("scanned_stmt.pdf", pdf_bytes, "application/pdf")},
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()
        self.assertTrue(data["batch_id"].startswith("batch_"))
        self.assertIn(data["file_format"], ("PDF_OCR", "PDF_TEXT"))
        self.assertEqual(data["file_format"], "PDF_OCR")
        self.assertGreaterEqual(data["total_rows_parsed"], 3)

        tx_rows = [r for r in data["rows"] if r["row_kind"] == "TRANSACTION"]
        self.assertGreaterEqual(len(tx_rows), 3)
        amounts = {round(r["amount"], 2) for r in tx_rows}
        self.assertTrue({250000.0, 120000.0, 45000.0}.issubset(amounts), f"Unexpected OCR amounts: {amounts}")
        for r in tx_rows:
            self.assertRegex(r["txn_date"], r"^\d{4}-\d{2}-\d{2}$")
            self.assertTrue(len(r["description"]) > 0)

    def test_bs04_duplicate_flagged_never_auto_dropped(self) -> None:
        """BS-04: Committed duplicate row + new row are both returned, duplicate flagged & selected=True."""
        manual_resp = self.client.post(
            "/api/transactions/manual",
            json={
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "entries": [
                    {
                        "txn_date": "2026-11-22",
                        "description": "NEFT CR-UNIQUE DUPLICATE PROBE",
                        "counterparty": "Probe Agro",
                        "reference_no": "UTRPROBE20261122",
                        "direction": "credit",
                        "amount": 77500.0,
                        "currency": "INR",
                        "category": "REVENUE_SALES",
                    }
                ],
            },
        )
        self.assertEqual(manual_resp.status_code, 201, manual_resp.text)
        committed_txn_id = manual_resp.json()["transactions"][0]["id"]

        csv_payload = "\n".join(
            [
                "Txn Date,Narration,Ref No,Debit,Credit,Balance",
                "22/11/2026,NEFT CR-UNIQUE DUPLICATE PROBE,UTRPROBE20261122,,77500.00,1327500.00",
                "23/11/2026,RTGS DR-BRAND NEW SUPPLIER ENTRY,UTRNEW20261123,31000.00,,1296500.00",
            ]
        )
        parse_resp = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("dup_check.csv", csv_payload.encode("utf-8"), "text/csv")},
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(parse_resp.status_code, 200, parse_resp.text)
        body = parse_resp.json()

        self.assertEqual(body["total_rows_parsed"], 2)
        self.assertEqual(len(body["rows"]), 2)
        self.assertEqual(body["potential_duplicates_count"], 1)

        dup_row = body["rows"][0]
        new_row = body["rows"][1]
        self.assertTrue(dup_row["is_potential_duplicate"])
        self.assertEqual(dup_row["duplicate_of_txn_id"], committed_txn_id)
        self.assertTrue(dup_row["selected"])
        self.assertFalse(new_row["is_potential_duplicate"])
        self.assertTrue(new_row["selected"])

    def test_bs05_stage_edit_add_manual_row_and_commit_atomic(self) -> None:
        """BS-05: Sample stage -> edit tags/metadata -> append manual row -> atomic commit + DB telemetry."""
        accts_before = self.client.get("/api/accounts?client_id=msme_acme_exports").json()
        hdfc_before = next(a for a in accts_before if a["id"] == "acc_hdfc_001")
        prior_balance = float(hdfc_before["current_balance"])

        sample_resp = self.client.post(
            "/api/bank-statements/sample",
            json={"client_id": "msme_acme_exports", "account_id": "acc_hdfc_001"},
        )
        self.assertEqual(sample_resp.status_code, 200, sample_resp.text)
        staged = sample_resp.json()
        self.assertEqual(staged["total_rows_parsed"], 10)
        self.assertGreaterEqual(staged["potential_duplicates_count"], 1)

        rows = staged["rows"]
        # Modify 1 staged row's category, custom_tags, and custom_metadata
        rows[3]["category"] = "EXPORT_RECEIPT"
        rows[3]["custom_tags"] = ["priority-review", "q4-audit"]
        rows[3]["custom_metadata"] = {"approved_by": "ananya", "lot_code": "RABI-88"}
        edited_desc = rows[3]["description"]
        edited_extra = rows[3]["raw_extra_columns"]

        # Append 1 user-added manual row
        rows.append(
            {
                "staging_row_id": "stg_user_manual_01",
                "source_row_index": None,
                "is_user_added": True,
                "selected": True,
                "row_kind": "TRANSACTION",
                "txn_date": "2026-12-01",
                "value_date": "2026-12-01",
                "description": "CASH PETTY FREIGHT TOPUP-MANUAL ROW",
                "counterparty": "Local Transporter",
                "reference_no": "MAN-PETTY-01",
                "direction": "debit",
                "amount": 12500.0,
                "currency": "INR",
                "fx_rate_to_inr": 1.0,
                "amount_inr": 12500.0,
                "running_balance": None,
                "category": "LOGISTICS_FREIGHT",
                "matched_invoice_id": None,
                "matched_invoice_number": None,
                "match_confidence": None,
                "is_potential_duplicate": False,
                "duplicate_of_txn_id": None,
                "duplicate_reason": None,
                "raw_extra_columns": {"Voucher_No": "VCH-901"},
                "custom_tags": ["cash-voucher", "user-added"],
                "custom_metadata": {"entered_via": "staging_grid"},
                "validation_warnings": [],
            }
        )

        commit_resp = self.client.post(
            "/api/bank-statements/commit",
            json={
                "batch_id": staged["batch_id"],
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "rows": rows,
                "apply_auto_reconcile": True,
            },
        )
        self.assertEqual(commit_resp.status_code, 200, commit_resp.text)
        commit_data = commit_resp.json()

        self.assertEqual(commit_data["status"], "COMMITTED")
        self.assertEqual(commit_data["committed_count"], 11)
        self.assertEqual(commit_data["user_added_count"], 1)
        self.assertGreaterEqual(commit_data["duplicates_included_count"], 1)
        self.assertEqual(
            commit_data["updated_account_balance"],
            round(prior_balance + commit_data["net_account_delta"], 2),
        )

        # Verify accounts balance via API & SQLite verbatim state
        accts_after = self.client.get("/api/accounts?client_id=msme_acme_exports").json()
        hdfc_after = next(a for a in accts_after if a["id"] == "acc_hdfc_001")
        self.assertEqual(hdfc_after["current_balance"], commit_data["updated_account_balance"])

        conn: sqlite3.Connection = get_connection()
        try:
            batch_row = conn.execute(
                "SELECT status, committed_rows_count FROM bank_statements_batches WHERE id = ?",
                (staged["batch_id"],),
            ).fetchone()
            self.assertIsNotNone(batch_row)
            self.assertEqual(batch_row["status"], "COMMITTED")
            self.assertEqual(batch_row["committed_rows_count"], 11)

            edited_db = conn.execute(
                "SELECT * FROM bank_transactions WHERE batch_id = ? AND description = ?",
                (staged["batch_id"], edited_desc),
            ).fetchone()
            self.assertIsNotNone(edited_db)
            self.assertEqual(edited_db["category"], "EXPORT_RECEIPT")
            self.assertEqual(json.loads(edited_db["custom_tags_json"]), ["priority-review", "q4-audit"])
            self.assertEqual(json.loads(edited_db["custom_metadata_json"]), {"approved_by": "ananya", "lot_code": "RABI-88"})
            self.assertEqual(json.loads(edited_db["raw_extra_columns_json"]), edited_extra)

            manual_db = conn.execute(
                "SELECT * FROM bank_transactions WHERE batch_id = ? AND is_user_added = 1",
                (staged["batch_id"],),
            ).fetchone()
            self.assertIsNotNone(manual_db)
            self.assertEqual(manual_db["source_type"], "MANUAL_ENTRY")
            self.assertEqual(json.loads(manual_db["raw_extra_columns_json"]), {"Voucher_No": "VCH-901"})
            self.assertEqual(json.loads(manual_db["custom_tags_json"]), ["cash-voucher", "user-added"])
            self.assertEqual(json.loads(manual_db["custom_metadata_json"]), {"entered_via": "staging_grid"})

            agent_row = conn.execute(
                "SELECT agent_type FROM agent_runs WHERE id = ?",
                (commit_data["agent_run_id"],),
            ).fetchone()
            self.assertIsNotNone(agent_row)
            self.assertEqual(agent_row["agent_type"], "STATEMENT_INGESTION")

            audit_row = conn.execute(
                "SELECT action, outcome FROM audit_logs WHERE id = ?",
                (commit_data["audit_log_id"],),
            ).fetchone()
            self.assertIsNotNone(audit_row)
            self.assertEqual(audit_row["action"], "STATEMENT_COMMIT")
            self.assertEqual(audit_row["outcome"], "SUCCESS")
        finally:
            conn.close()

    def test_bs06_manual_bulk_transaction_endpoint(self) -> None:
        """BS-06: POST /api/transactions/manual inserts INR + USD entries atomically with FX conversion."""
        accts_before = self.client.get("/api/accounts?client_id=msme_acme_exports").json()
        hdfc_before = next(a for a in accts_before if a["id"] == "acc_hdfc_001")
        prior_balance = float(hdfc_before["current_balance"])

        resp = self.client.post(
            "/api/transactions/manual",
            json={
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "entries": [
                    {
                        "txn_date": "2026-12-01",
                        "description": "OFF-STATEMENT PETTY DIESEL EXPENSE",
                        "counterparty": "HPCL Fuel Station",
                        "reference_no": "CASH-001",
                        "direction": "debit",
                        "amount": 15000.0,
                        "currency": "INR",
                        "category": "LOGISTICS_FREIGHT",
                        "custom_tags": ["petty-cash"],
                        "custom_metadata": {"site": "Pune-MIDC", "approved": True},
                    },
                    {
                        "txn_date": "2026-12-01",
                        "description": "WIRE CR-USD DIRECT CLIENT SETTLEMENT",
                        "counterparty": "Pacific Agro Pte",
                        "reference_no": "SWF-MAN-902",
                        "direction": "credit",
                        "amount": 1000.0,
                        "currency": "USD",
                        "category": "EXPORT_RECEIPT",
                        "custom_tags": ["fx-receipt"],
                        "custom_metadata": {"contract": "EXP-2026-88"},
                    },
                ],
            },
        )
        self.assertEqual(resp.status_code, 201, resp.text)
        data = resp.json()
        self.assertEqual(data["inserted_count"], 2)
        self.assertEqual(len(data["transactions"]), 2)

        by_ccy = {t["currency"]: t for t in data["transactions"]}
        inr_tx = by_ccy["INR"]
        usd_tx = by_ccy["USD"]
        self.assertGreater(usd_tx["fx_rate_to_inr"], 50.0)
        self.assertAlmostEqual(usd_tx["amount_inr"], round(1000.0 * usd_tx["fx_rate_to_inr"], 2), places=1)
        self.assertEqual(usd_tx["custom_metadata"], {"contract": "EXP-2026-88"})
        self.assertEqual(inr_tx["custom_metadata"], {"site": "Pune-MIDC", "approved": True})

        expected_balance = round(prior_balance - inr_tx["amount_inr"] + usd_tx["amount_inr"], 2)
        self.assertAlmostEqual(data["updated_account_balance"], expected_balance, places=1)

        conn = get_connection()
        try:
            audit = conn.execute(
                "SELECT action, outcome FROM audit_logs WHERE id = ?",
                (data["audit_log_id"],),
            ).fetchone()
            self.assertIsNotNone(audit)
            self.assertEqual(audit["action"], "MANUAL_TRANSACTION_CREATE")
            self.assertEqual(audit["outcome"], "SUCCESS")
        finally:
            conn.close()

    def test_auto_reconcile_endpoint(self) -> None:
        """Auto-reconcile matches an unmatched transaction referencing an open invoice."""
        # Create an unmatched manual debit referencing open seeded invoice SUP-2026-402 (INR 1,850,000)
        create_resp = self.client.post(
            "/api/transactions/manual",
            json={
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "entries": [
                    {
                        "txn_date": "2026-12-01",
                        "description": "RTGS DR-CHEMIESYNTH SETTLEMENT SUP-2026-402",
                        "counterparty": "ChemieSynth Intermediate Ltd",
                        "reference_no": "SUP-2026-402",
                        "direction": "debit",
                        "amount": 1850000.0,
                        "currency": "INR",
                        "category": "SUPPLIER_PAYMENT",
                    }
                ],
            },
        )
        self.assertEqual(create_resp.status_code, 201, create_resp.text)
        txn_id = create_resp.json()["transactions"][0]["id"]

        rec_resp = self.client.post(
            "/api/transactions/auto-reconcile",
            json={"client_id": "msme_acme_exports"},
        )
        self.assertEqual(rec_resp.status_code, 200, rec_resp.text)
        rec = rec_resp.json()
        self.assertGreaterEqual(rec["matched_count"], 1)
        matched_ids = {m["transaction_id"]: m["invoice_number"] for m in rec["matches"]}
        self.assertIn(txn_id, matched_ids)
        self.assertEqual(matched_ids[txn_id], "SUP-2026-402")

        # Confirm invoice status updated to PAID
        inv_resp = self.client.get("/api/invoices?client_id=msme_acme_exports&search=SUP-2026-402")
        self.assertEqual(inv_resp.status_code, 200)
        inv = inv_resp.json()["invoices"][0]
        self.assertEqual(inv["status"], "PAID")

    def test_edge_cases_double_commit_manual_batch_html_xls_and_validation(self) -> None:
        """Edge cases: double-commit 409 guard, UI manual_batch commit, HTML .xls export, & invalid files."""
        # 1. Empty & unsupported file rejections
        empty_resp = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("empty.csv", b"", "text/csv")},
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(empty_resp.status_code, 400)
        self.assertEqual(empty_resp.json()["error"]["code"], "EMPTY_FILE")

        bad_ext = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("stmt.json", b"{}", "application/json")},
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(bad_ext.status_code, 400)
        self.assertEqual(bad_ext.json()["error"]["code"], "UNSUPPORTED_FILE_FORMAT")

        # 2. Disguised HTML netbanking .xls file
        html_xls = (
            "<html><body><table>"
            "<tr><th>Txn Date</th><th>Narration</th><th>Debit</th><th>Credit</th><th>Branch_Code</th></tr>"
            "<tr><td>25/11/2026</td><td>NEFT CR-DECCAN CROP CARE</td><td></td><td>98000.00</td><td>MUM-01</td></tr>"
            "</table></body></html>"
        ).encode("utf-8")
        xls_resp = self.client.post(
            "/api/bank-statements/parse",
            files={"file": ("netbanking_export.xls", html_xls, "application/vnd.ms-excel")},
            data={"account_id": "acc_hdfc_001", "client_id": "msme_acme_exports"},
        )
        self.assertEqual(xls_resp.status_code, 200, xls_resp.text)
        xls_data = xls_resp.json()
        self.assertEqual(xls_data["file_format"], "XLS")
        self.assertEqual(xls_data["total_rows_parsed"], 1)
        self.assertEqual(xls_data["rows"][0]["raw_extra_columns"]["Branch_Code"], "MUM-01")

        # 3. Double-commit same batch must return 409 BATCH_ALREADY_COMMITTED
        commit1 = self.client.post(
            "/api/bank-statements/commit",
            json={
                "batch_id": xls_data["batch_id"],
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "rows": xls_data["rows"],
                "apply_auto_reconcile": False,
            },
        )
        self.assertEqual(commit1.status_code, 200, commit1.text)
        commit2 = self.client.post(
            "/api/bank-statements/commit",
            json={
                "batch_id": xls_data["batch_id"],
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "rows": xls_data["rows"],
                "apply_auto_reconcile": False,
            },
        )
        self.assertEqual(commit2.status_code, 409, commit2.text)
        self.assertEqual(commit2.json()["error"]["code"], "BATCH_ALREADY_COMMITTED")

        # 4. UI-created manual_batch_* staging session (without prior file upload) commits cleanly
        manual_commit = self.client.post(
            "/api/bank-statements/commit",
            json={
                "batch_id": "manual_batch_ui_test_01",
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "rows": [
                    {
                        "staging_row_id": "manual_row_1",
                        "source_row_index": None,
                        "is_user_added": True,
                        "selected": True,
                        "row_kind": "TRANSACTION",
                        "txn_date": "2026-12-01",
                        "description": "DIRECT MANUAL STAGING ROW",
                        "direction": "credit",
                        "amount": 5000.0,
                        "currency": "INR",
                        "fx_rate_to_inr": 1.0,
                        "amount_inr": 5000.0,
                        "category": "REVENUE_SALES",
                        "custom_tags": ["manual-added"],
                        "custom_metadata": {"source": "ui_grid"},
                    }
                ],
                "apply_auto_reconcile": False,
            },
        )
        self.assertEqual(manual_commit.status_code, 200, manual_commit.text)
        self.assertEqual(manual_commit.json()["status"], "COMMITTED")
        self.assertEqual(manual_commit.json()["user_added_count"], 1)

        # 5. Unknown batch_id still returns 404 BATCH_NOT_FOUND
        missing_commit = self.client.post(
            "/api/bank-statements/commit",
            json={
                "batch_id": "batch_nonexistent_999",
                "client_id": "msme_acme_exports",
                "account_id": "acc_hdfc_001",
                "rows": [],
            },
        )
        self.assertEqual(missing_commit.status_code, 404)
        self.assertEqual(missing_commit.json()["error"]["code"], "BATCH_NOT_FOUND")


if __name__ == "__main__":
    unittest.main()
