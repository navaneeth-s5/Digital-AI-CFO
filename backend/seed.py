"""Idempotent pilot MSME & Bank RM synthetic dataset seeder."""

from __future__ import annotations

import json
import sqlite3
from datetime import date, datetime, timedelta, timezone

from config import DEFAULT_RM_ID, DEFAULT_RM_NAME, FALLBACK_FX_RATES_TO_INR
from db import tx
from services.statement_parser import compute_dedup_fingerprint

DEMO_CLIENT_ID: str = "msme_acme_exports"


def seed_database(conn: sqlite3.Connection) -> bool:
    """Idempotently populate pilot MSME, accounts, 60d transactions, invoices, FX holdings, consents, and referrals.

    Returns True if seed ran, False if accounts table already contained data.
    """
    existing = conn.execute("SELECT COUNT(*) AS cnt FROM accounts").fetchone()
    if existing and int(existing["cnt"]) > 0:
        return False

    today = date.today()
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    expires_iso = (datetime.now(timezone.utc) + timedelta(days=90)).strftime("%Y-%m-%dT%H:%M:%SZ")

    with tx(conn):
        # 1. RM Portfolio Clients
        clients = [
            (
                DEMO_CLIENT_ID,
                "Acme Agro Exports Pvt Ltd",
                "Agro Chemicals & Crop Exports",
                "27AABCA8921F1Z4",
                64000000.0,
                DEFAULT_RM_ID,
                DEFAULT_RM_NAME,
                "GROWTH_MSME",
                "INR",
                78,
                "MODERATE",
                78.4,
                now_iso,
                now_iso,
            ),
            (
                "msme_zenith_auto",
                "Zenith Precision Auto Components",
                "Automotive Tier-2 Manufacturing",
                "27AAACZ4410M1Z9",
                112000000.0,
                DEFAULT_RM_ID,
                DEFAULT_RM_NAME,
                "MID_CORPORATE",
                "INR",
                86,
                "LOW",
                84.2,
                now_iso,
                now_iso,
            ),
            (
                "msme_coastal_textiles",
                "Coastal Loom Textiles LLP",
                "Apparel & Home Textiles",
                "33AABFC9120K1Z2",
                38500000.0,
                DEFAULT_RM_ID,
                DEFAULT_RM_NAME,
                "EMERGING_MSME",
                "INR",
                61,
                "WATCH",
                52.0,
                now_iso,
                now_iso,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO rm_clients (
                client_id, business_name, industry, gstin, annual_turnover_inr,
                primary_rm_id, primary_rm_name, relationship_tier, base_currency,
                health_score, risk_band, primary_bank_share_pct, last_activity_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            clients,
        )

        # 2. Accounts (Exact IDs & balances from ARCHITECTURE.md §9)
        accounts = [
            (
                "acc_hdfc_001",
                DEMO_CLIENT_ID,
                "HDFC Bank",
                "XXXX4821",
                "CURRENT",
                "INR",
                1250000.0,
                1000000.0,
                "HDFC0000060",
                1,
                now_iso,
                now_iso,
            ),
            (
                "acc_icici_eefc",
                DEMO_CLIENT_ID,
                "ICICI Bank EEFC FX",
                "XXXX9104",
                "EEFC_FX",
                "USD",
                25000.0,
                0.0,
                "ICICINBBCTS",
                0,
                now_iso,
                now_iso,
            ),
            (
                "acc_sbi_cc",
                DEMO_CLIENT_ID,
                "SBI Cash Credit",
                "XXXX3310",
                "OD_CC",
                "INR",
                235200.0,
                500000.0,
                "SBIN0000300",
                0,
                now_iso,
                now_iso,
            ),
            (
                "acc_zenith_001",
                "msme_zenith_auto",
                "HDFC Bank",
                "XXXX7742",
                "CURRENT",
                "INR",
                4820000.0,
                2500000.0,
                "HDFC0000060",
                1,
                now_iso,
                now_iso,
            ),
            (
                "acc_coastal_001",
                "msme_coastal_textiles",
                "Axis Bank",
                "XXXX1905",
                "CURRENT",
                "INR",
                690000.0,
                400000.0,
                "UTIB0000004",
                1,
                now_iso,
                now_iso,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO accounts (
                id, client_id, bank_name, account_number_masked, account_type,
                currency, current_balance, od_limit, ifsc_or_swift, is_primary,
                last_synced_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            accounts,
        )

        # 3. Operational Domestic & Export Invoices (leaves the 7 real PDFs for OCR ingestion)
        usd_rate = FALLBACK_FX_RATES_TO_INR["USD"]
        eur_rate = FALLBACK_FX_RATES_TO_INR["EUR"]
        seeded_invoices = [
            (
                "inv_seed_001",
                DEMO_CLIENT_ID,
                None,
                None,
                "PO_INVOICE",
                "RECEIVABLE",
                "INV-2026-089",
                "PO-UPL-4412",
                None,
                "UPL Europe Ltd",
                "GB884120991",
                (today - timedelta(days=52)).isoformat(),
                (today - timedelta(days=52)).isoformat(),
                (today - timedelta(days=22)).isoformat(),
                "USD",
                4540.0,
                0.0,
                4540.0,
                4540.0,
                usd_rate,
                round(4540.0 * usd_rate, 2),
                0.0,
                "OVERDUE",
                1,
                1,
                "SEED",
                1.0,
                json.dumps([{"description": "Crop Protection Active Batch #89", "quantity": 1, "unit_price": 4540.0, "amount": 4540.0}]),
                json.dumps({"region": "Europe"}),
                None,
                "[]",
                None,
                1,
                now_iso,
                now_iso,
            ),
            (
                "inv_seed_002",
                DEMO_CLIENT_ID,
                None,
                None,
                "PO_INVOICE",
                "RECEIVABLE",
                "INV-2026-104",
                "PO-DE-8831",
                None,
                "Nordic Agro GmbH",
                "DE298441002",
                (today - timedelta(days=38)).isoformat(),
                (today - timedelta(days=38)).isoformat(),
                (today - timedelta(days=8)).isoformat(),
                "EUR",
                7200.0,
                0.0,
                7200.0,
                7200.0,
                eur_rate,
                round(7200.0 * eur_rate, 2),
                0.0,
                "OVERDUE",
                1,
                1,
                "SEED",
                1.0,
                json.dumps([{"description": "Bio-stimulant Formulation Drums", "quantity": 40, "unit_price": 180.0, "amount": 7200.0}]),
                json.dumps({"region": "Germany"}),
                None,
                "[]",
                None,
                1,
                now_iso,
                now_iso,
            ),
            (
                "inv_seed_003",
                DEMO_CLIENT_ID,
                None,
                None,
                "PO_INVOICE",
                "RECEIVABLE",
                "INV-2026-118",
                "PO-KRS-991",
                None,
                "Kaveri Agri Distributors",
                "27AABCK4410E1Z1",
                (today - timedelta(days=12)).isoformat(),
                (today - timedelta(days=12)).isoformat(),
                (today + timedelta(days=32)).isoformat(),
                "INR",
                415254.24,
                74745.76,
                490000.0,
                490000.0,
                1.0,
                490000.0,
                0.0,
                "OPEN",
                1,
                1,
                "SEED",
                1.0,
                json.dumps([{"description": "Domestic Foliar Micronutrients (GST 18%)", "quantity": 500, "unit_price": 830.51, "tax_pct": 18.0, "amount": 415254.24}]),
                json.dumps({"region": "Maharashtra"}),
                None,
                "[]",
                None,
                1,
                now_iso,
                now_iso,
            ),
            (
                "inv_seed_007",
                DEMO_CLIENT_ID,
                None,
                None,
                "PO_INVOICE",
                "PAYABLE",
                "SUP-2026-435",
                "PO-PET-2026-92",
                None,
                "Reliance Petrochemicals Ltd",
                "27AAACR5055K1Z5",
                (today - timedelta(days=6)).isoformat(),
                (today - timedelta(days=6)).isoformat(),
                (today + timedelta(days=24)).isoformat(),
                "INR",
                2271186.44,
                408813.56,
                2680000.0,
                2680000.0,
                1.0,
                2680000.0,
                0.0,
                "OPEN",
                1,
                1,
                "SEED",
                1.0,
                json.dumps([{"description": "Q4 Polymer & Solvent Bulk Allocation (GST 18%)", "quantity": 1, "unit_price": 2271186.44, "tax_pct": 18.0, "amount": 2271186.44}]),
                json.dumps({"priority": "high"}),
                None,
                "[]",
                None,
                1,
                now_iso,
                now_iso,
            ),
            (
                "inv_seed_004",
                DEMO_CLIENT_ID,
                None,
                None,
                "PO_INVOICE",
                "PAYABLE",
                "SUP-2026-402",
                "PO-RM-2026-71",
                None,
                "ChemieSynth Intermediate Ltd",
                "24AAACC7721B1Z8",
                (today - timedelta(days=18)).isoformat(),
                (today - timedelta(days=18)).isoformat(),
                (today + timedelta(days=12)).isoformat(),
                "INR",
                1567796.61,
                282203.39,
                1850000.0,
                1850000.0,
                1.0,
                1850000.0,
                0.0,
                "OPEN",
                1,
                1,
                "SEED",
                1.0,
                json.dumps([{"description": "Technical Grade Active Ingredient Bulk Lot", "quantity": 1000, "unit_price": 1567.80, "tax_pct": 18.0, "amount": 1567796.61}]),
                json.dumps({"priority": "critical"}),
                None,
                "[]",
                None,
                1,
                now_iso,
                now_iso,
            ),
            (
                "inv_seed_005",
                DEMO_CLIENT_ID,
                None,
                None,
                "PO_INVOICE",
                "PAYABLE",
                "SUP-2026-419",
                "PO-IMP-2026-88",
                None,
                "Sinochem Specialty Solvents",
                None,
                (today - timedelta(days=10)).isoformat(),
                (today - timedelta(days=10)).isoformat(),
                (today + timedelta(days=20)).isoformat(),
                "USD",
                19500.0,
                0.0,
                19500.0,
                19500.0,
                usd_rate,
                round(19500.0 * usd_rate, 2),
                0.0,
                "OPEN",
                1,
                1,
                "SEED",
                1.0,
                json.dumps([{"description": "Imported Emulsifier Solvent CIF Nhava Sheva", "quantity": 1, "unit_price": 19500.0, "amount": 19500.0}]),
                json.dumps({"incoterm": "CIF"}),
                None,
                "[]",
                None,
                1,
                now_iso,
                now_iso,
            ),
            (
                "inv_seed_006",
                DEMO_CLIENT_ID,
                None,
                None,
                "NON_PO_INVOICE",
                "PAYABLE",
                "FRT-2026-210",
                None,
                None,
                "BlueDart Global Logistics",
                "27AAACB0446L1Z5",
                (today - timedelta(days=40)).isoformat(),
                (today - timedelta(days=40)).isoformat(),
                (today - timedelta(days=5)).isoformat(),
                "INR",
                156779.66,
                28220.34,
                185000.0,
                185000.0,
                1.0,
                185000.0,
                0.0,
                "OVERDUE",
                1,
                1,
                "SEED",
                1.0,
                json.dumps([{"description": "Export Air Freight & Customs Clearance", "quantity": 1, "unit_price": 156779.66, "tax_pct": 18.0, "amount": 156779.66}]),
                json.dumps({}),
                None,
                "[]",
                None,
                1,
                now_iso,
                now_iso,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO invoices (
                id, client_id, source_filename, file_sha256, doc_type, direction,
                invoice_number, po_number, reference_invoice_number, counterparty_name,
                counterparty_tax_id, issue_date, original_date_raw, due_date, currency,
                subtotal_amount, tax_amount, gross_amount, signed_amount, fx_rate_to_inr,
                signed_amount_inr, paid_amount, status, page_count, pages_ocr_processed,
                ocr_engine, ocr_confidence, line_items_json, extracted_fields_json,
                raw_ocr_text, warnings_json, reconciled_txn_id, human_reviewed,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            seeded_invoices,
        )

        # 4. 60 Days of Deterministic Transactions (~52 rows) + 2 Intentional Spend Anomalies
        txn_specs: list[tuple[int, str, str, str, str, str, float, str, str, str]] = [
            # (days_ago, account_id, desc, counterparty, ref, direction, amount, ccy, category, recon_status)
            (58, "acc_hdfc_001", "PAYROLL BATCH-OCT 2026 SALARIES", "Acme Payroll Clearing", "SAL261001", "debit", 415000.0, "INR", "PAYROLL", "MATCHED"),
            (56, "acc_hdfc_001", "RENT & PLANT LEASE-MIDC PUNE", "MIDC Industrial Estates", "RENT2610", "debit", 95000.0, "INR", "RENT_UTILITIES", "MATCHED"),
            (55, "acc_hdfc_001", "NEFT CR-SAHYADRI AGRO STORES", "Sahyadri Agro Stores", "NEFT261005", "credit", 310000.0, "INR", "REVENUE_SALES", "MATCHED"),
            (53, "acc_hdfc_001", "RTGS DR-CHEMIESYNTH INTERMEDIATE", "ChemieSynth Intermediate Ltd", "RTGS261008", "debit", 132000.0, "INR", "SUPPLIER_PAYMENT", "MATCHED"),
            (51, "acc_hdfc_001", "NEFT DR-MAERSK OCEAN FREIGHT", "Maersk Line India", "FRT261010", "debit", 82000.0, "INR", "LOGISTICS_FREIGHT", "MATCHED"),
            (49, "acc_sbi_cc", "TERM LOAN & CC EMI DEBIT", "State Bank of India", "EMI261012", "debit", 65000.0, "INR", "LOAN_EMI", "MATCHED"),
            (48, "acc_icici_eefc", "SWIFT EXPORT CR-THAMES VALLEY UK", "Thames Valley Distributors", "SWF261014", "credit", 5400.0, "USD", "EXPORT_RECEIPT", "MATCHED"),
            (46, "acc_hdfc_001", "NEFT CR-DECCAN CROP CARE", "Deccan Crop Care", "NEFT261016", "credit", 265000.0, "INR", "REVENUE_SALES", "MATCHED"),
            (44, "acc_hdfc_001", "UPI DR-INDUS PACKAGING CARTONS", "Indus Packaging Pvt Ltd", "UPI261018", "debit", 118000.0, "INR", "SUPPLIER_PAYMENT", "MATCHED"),
            (42, "acc_hdfc_001", "GST CHALLAN GSTR3B OCT", "CBIC GSTN Portal", "GST261020", "debit", 182000.0, "INR", "TAX_GST", "MATCHED"),
            (41, "acc_hdfc_001", "NEFT DR-DHL EXPRESS AIRWAY", "DHL Express India", "FRT261021", "debit", 79500.0, "INR", "LOGISTICS_FREIGHT", "MATCHED"),
            (39, "acc_hdfc_001", "NEFT CR-NARMADA SEEDS PVT LTD", "Narmada Seeds Pvt Ltd", "NEFT261023", "credit", 390000.0, "INR", "REVENUE_SALES", "MATCHED"),
            (37, "acc_hdfc_001", "RTGS DR-BHARAT SPECIALTY CHEM", "Bharat Specialty Chemicals", "RTGS261025", "debit", 125000.0, "INR", "SUPPLIER_PAYMENT", "MATCHED"),
            (35, "acc_hdfc_001", "BESCOM & PLANT POWER BILL", "MSEDCL Utility", "UTL261027", "debit", 42000.0, "INR", "RENT_UTILITIES", "MATCHED"),
            (34, "acc_hdfc_001", "HDFC BANK FX & WIRE FEE", "HDFC Treasury", "CHG261028", "debit", 4200.0, "INR", "BANK_CHARGES", "MATCHED"),
            (32, "acc_icici_eefc", "SWIFT EXPORT CR-PACIFIC AGRO SG", "Pacific Agro Pte Ltd", "SWF261030", "credit", 6200.0, "USD", "EXPORT_RECEIPT", "MATCHED"),
            (30, "acc_hdfc_001", "PAYROLL BATCH-NOV 2026 SALARIES", "Acme Payroll Clearing", "SAL261101", "debit", 420000.0, "INR", "PAYROLL", "MATCHED"),
            (28, "acc_hdfc_001", "NEFT DR-BLUEDART CARGO", "BlueDart Global Logistics", "FRT261103", "debit", 84000.0, "INR", "LOGISTICS_FREIGHT", "MATCHED"),
            (27, "acc_hdfc_001", "NEFT CR-KAVERI AGRI DIST", "Kaveri Agri Distributors", "NEFT261104", "credit", 345000.0, "INR", "REVENUE_SALES", "MATCHED"),
            (25, "acc_hdfc_001", "RENT & PLANT LEASE-MIDC PUNE", "MIDC Industrial Estates", "RENT2611", "debit", 95000.0, "INR", "RENT_UTILITIES", "MATCHED"),
            (24, "acc_hdfc_001", "RTGS DR-GUJARAT SOLVENTS", "Gujarat Solvents Corp", "RTGS261107", "debit", 136000.0, "INR", "SUPPLIER_PAYMENT", "MATCHED"),
            (22, "acc_hdfc_001", "NEFT CR-MALWA FARM INPUTS", "Malwa Farm Inputs", "NEFT261109", "credit", 280000.0, "INR", "REVENUE_SALES", "UNMATCHED"),
            (20, "acc_sbi_cc", "TERM LOAN & CC EMI DEBIT", "State Bank of India", "EMI261110", "debit", 65000.0, "INR", "LOAN_EMI", "MATCHED"),
            (19, "acc_hdfc_001", "NEFT DR-CONCOR RAIL FREIGHT", "CONCOR India", "FRT261112", "debit", 76000.0, "INR", "LOGISTICS_FREIGHT", "MATCHED"),
            (17, "acc_hdfc_001", "RTGS DR-SUPREME AGRO INPUTS", "Supreme Agro Inputs", "RTGS261114", "debit", 119000.0, "INR", "SUPPLIER_PAYMENT", "MATCHED"),
            (15, "acc_icici_eefc", "SWIFT EXPORT CR-EUROCHEM BV", "EuroChem BV", "SWF261116", "credit", 4800.0, "EUR", "EXPORT_RECEIPT", "UNMATCHED"),
            (13, "acc_hdfc_001", "NEFT CR-VIDARBHA BIO TECH", "Vidarbha Bio Tech", "NEFT261118", "credit", 410000.0, "INR", "REVENUE_SALES", "MATCHED"),
            (12, "acc_hdfc_001", "GST CHALLAN GSTR3B NOV", "CBIC GSTN Portal", "GST261120", "debit", 185000.0, "INR", "TAX_GST", "MATCHED"),
            (11, "acc_hdfc_001", "NEFT DR-ALLCARGO SHIPPING", "Allcargo Logistics", "FRT261121", "debit", 81500.0, "INR", "LOGISTICS_FREIGHT", "MATCHED"),
            (9, "acc_hdfc_001", "UPI DR-BHARAT CONTAINERS", "Bharat Containers", "UPI261122", "debit", 128000.0, "INR", "SUPPLIER_PAYMENT", "UNMATCHED"),
            (8, "acc_hdfc_001", "NEFT CR-GODAVARI SEEDS", "Godavari Seeds", "NEFT261123", "credit", 295000.0, "INR", "REVENUE_SALES", "UNMATCHED"),
            # Anomaly 1: LOGISTICS_FREIGHT high Z-score (> 2.2 against ~81k median)
            (7, "acc_hdfc_001", "RTGS DR-WTS INTL EMERGENCY AIR FREIGHT SURCHARGE", "WTS Int'l Cargo", "FRT261124ANOM", "debit", 285000.0, "INR", "LOGISTICS_FREIGHT", "UNMATCHED"),
            (6, "acc_hdfc_001", "NEFT DR-MAERSK FEEDER VESSEL", "Maersk Line India", "FRT261125", "debit", 83000.0, "INR", "LOGISTICS_FREIGHT", "MATCHED"),
            (5, "acc_hdfc_001", "RTGS DR-WESTERN POLYMERS", "Western Polymers Ltd", "RTGS261126", "debit", 141000.0, "INR", "SUPPLIER_PAYMENT", "UNMATCHED"),
            # Anomaly 2: SUPPLIER_PAYMENT high Z-score (> 2.2 against ~128k median)
            (4, "acc_hdfc_001", "RTGS DR-EMERGENCY SPOT API PROCUREMENT LOT", "ChemTrade Global", "SUP261127ANOM", "debit", 540000.0, "INR", "SUPPLIER_PAYMENT", "UNMATCHED"),
            (3, "acc_hdfc_001", "NEFT CR-SOUTH INDIA PLANTATIONS", "South India Plantations", "NEFT261128", "credit", 360000.0, "INR", "REVENUE_SALES", "UNMATCHED"),
            (2, "acc_hdfc_001", "HDFC BANK FX CONVERSION FEE", "HDFC Treasury", "CHG261129", "debit", 3600.0, "INR", "BANK_CHARGES", "MATCHED"),
            (1, "acc_hdfc_001", "NEFT DR-CHEMIESYNTH ADVANCE", "ChemieSynth Intermediate Ltd", "RTGS261130", "debit", 122000.0, "INR", "SUPPLIER_PAYMENT", "UNMATCHED"),
        ]

        txn_rows = []
        running = 1250000.0
        for idx, (d_ago, acc_id, desc, cp, ref, direction, amt, ccy, cat, recon) in enumerate(txn_specs):
            dt_str = (today - timedelta(days=d_ago)).isoformat()
            fx_r = FALLBACK_FX_RATES_TO_INR.get(ccy, 1.0)
            amt_inr = round(amt * fx_r, 2)
            running += amt_inr if direction == "credit" else -amt_inr
            fp = compute_dedup_fingerprint(DEMO_CLIENT_ID, acc_id, dt_str, amt, direction, desc)
            txn_rows.append(
                (
                    f"txn_seed_{idx + 1:03d}",
                    DEMO_CLIENT_ID,
                    acc_id,
                    None,
                    "SEED",
                    idx,
                    0,
                    dt_str,
                    dt_str,
                    desc,
                    cp,
                    ref,
                    direction,
                    amt,
                    ccy,
                    fx_r,
                    amt_inr,
                    round(running, 2),
                    cat,
                    None,
                    recon,
                    None,
                    fp,
                    0,
                    json.dumps({"UTR_Number": ref, "Branch_Code": "MUM-FORT-04"}),
                    json.dumps(["seeded"]),
                    json.dumps({"ledger_origin": "cbs_seed"}),
                    None,
                    now_iso,
                )
            )

        # Also seed minimal transactions for zenith & coastal so RM brief has real numbers
        for cid, acc_id, rev, exp in (
            ("msme_zenith_auto", "acc_zenith_001", 890000.0, 610000.0),
            ("msme_coastal_textiles", "acc_coastal_001", 340000.0, 315000.0),
        ):
            dt_str = (today - timedelta(days=5)).isoformat()
            txn_rows.append(
                (
                    f"txn_{cid}_01",
                    cid,
                    acc_id,
                    None,
                    "SEED",
                    0,
                    0,
                    dt_str,
                    dt_str,
                    "NEFT CR-MONTHLY OEM DISPATCH SETTLEMENT",
                    "OEM Client",
                    f"REF{cid[-4:].upper()}01",
                    "credit",
                    rev,
                    "INR",
                    1.0,
                    rev,
                    rev,
                    "REVENUE_SALES",
                    None,
                    "MATCHED",
                    None,
                    compute_dedup_fingerprint(cid, acc_id, dt_str, rev, "credit", "NEFT CR-MONTHLY OEM DISPATCH SETTLEMENT"),
                    0,
                    "{}",
                    "[]",
                    "{}",
                    None,
                    now_iso,
                )
            )
            txn_rows.append(
                (
                    f"txn_{cid}_02",
                    cid,
                    acc_id,
                    None,
                    "SEED",
                    1,
                    0,
                    dt_str,
                    dt_str,
                    "PAYROLL & RAW MATERIAL DISBURSEMENT",
                    "Payroll & Suppliers",
                    f"REF{cid[-4:].upper()}02",
                    "debit",
                    exp,
                    "INR",
                    1.0,
                    exp,
                    rev - exp,
                    "SUPPLIER_PAYMENT",
                    None,
                    "MATCHED",
                    None,
                    compute_dedup_fingerprint(cid, acc_id, dt_str, exp, "debit", "PAYROLL & RAW MATERIAL DISBURSEMENT"),
                    0,
                    "{}",
                    "[]",
                    "{}",
                    None,
                    now_iso,
                )
            )

        conn.executemany(
            """
            INSERT INTO bank_transactions (
                id, client_id, account_id, batch_id, source_type, source_row_index,
                is_user_added, txn_date, value_date, description, counterparty, reference_no,
                direction, amount, currency, fx_rate_to_inr, amount_inr, running_balance,
                category, sub_category, reconciliation_status, matched_invoice_id,
                dedup_fingerprint, is_potential_duplicate, raw_extra_columns_json,
                custom_tags_json, custom_metadata_json, notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            txn_rows,
        )

        # 5. Default FX Holdings ($25,000 USD, €15,000 EUR, £4,500 GBP)
        holdings = [
            (
                "fxh_usd_01",
                DEMO_CLIENT_ID,
                "USD",
                25000.0,
                "EEFC_OR_TREASURY",
                90.80,
                93.00,
                "Q4 North America export proceeds in EEFC account",
                now_iso,
            ),
            (
                "fxh_eur_01",
                DEMO_CLIENT_ID,
                "EUR",
                15000.0,
                "EEFC_OR_TREASURY",
                99.50,
                102.00,
                "European crop protection buyer receipts",
                now_iso,
            ),
            (
                "fxh_gbp_01",
                DEMO_CLIENT_ID,
                "GBP",
                4500.0,
                "EEFC_OR_TREASURY",
                119.20,
                122.00,
                "UK trade settlement reserve",
                now_iso,
            ),
            (
                "fxh_zenith_usd",
                "msme_zenith_auto",
                "USD",
                40000.0,
                "EEFC_OR_TREASURY",
                91.10,
                93.20,
                "Auto OEM export receivables",
                now_iso,
            ),
        ]
        conn.executemany(
            """
            INSERT INTO fx_holdings (
                id, client_id, currency, held_amount, holding_type,
                avg_cost_rate_inr, target_conversion_rate, notes, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            holdings,
        )

        # 6. Initial Consents (Acme ACTIVE, Zenith ACTIVE, Coastal REVOKED)
        consents = [
            (
                "cons_acme_rm_01",
                DEMO_CLIENT_ID,
                "BANK_RM",
                "Portfolio monitoring and working-capital advisory",
                json.dumps(["SUMMARY_KPI", "CASHFLOW_FORECAST", "WORKING_CAPITAL_SIGNAL", "FX_EXPOSURE_SUMMARY"]),
                "ACTIVE",
                "usr_ananya_rao",
                now_iso,
                expires_iso,
                None,
                None,
            ),
            (
                "cons_zenith_rm_01",
                "msme_zenith_auto",
                "BANK_RM",
                "Corporate RM portfolio relationship monitoring",
                json.dumps(["SUMMARY_KPI", "CASHFLOW_FORECAST", "FX_EXPOSURE_SUMMARY"]),
                "ACTIVE",
                "usr_zenith_cfo",
                now_iso,
                expires_iso,
                None,
                None,
            ),
            (
                "cons_coastal_rm_01",
                "msme_coastal_textiles",
                "BANK_RM",
                "Working capital & FX treasury advisory",
                json.dumps(["SUMMARY_KPI", "WORKING_CAPITAL_SIGNAL"]),
                "REVOKED",
                "usr_coastal_partner",
                now_iso,
                expires_iso,
                now_iso,
                "Paused RM sharing pending quarterly internal audit",
            ),
        ]
        conn.executemany(
            """
            INSERT INTO consents (
                id, client_id, grantee_role, purpose, scopes_json,
                status, granted_by, granted_at, expires_at, revoked_at, revocation_reason
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            consents,
        )

        # 7. Draft Working Capital Referral ready for MSME_OWNER approval
        gap_dt = (today + timedelta(days=24)).isoformat()
        conn.execute(
            """
            INSERT INTO working_capital_referrals (
                id, client_id, estimated_gap_inr, gap_peak_date, recommended_facility,
                requested_amount_inr, rationale, supporting_metrics_json, status,
                consent_id, msme_approved_by, msme_approved_at, assigned_rm_id,
                rm_notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT_SUGGESTION', NULL, NULL, NULL, ?, NULL, ?, ?)
            """,
            (
                "ref_acme_01",
                DEMO_CLIENT_ID,
                415000.0,
                gap_dt,
                "OVERDRAFT_ENHANCEMENT",
                500000.0,
                "Temporary 30-day cash gap triggered by Chemist/Solvent AP maturities prior to overdue export AR realization.",
                json.dumps({"eligible_ar_collateral_inr": 965000.0, "estimated_monthly_cost_inr": 4375.0}),
                DEFAULT_RM_ID,
                now_iso,
                now_iso,
            ),
        )

        # 8. Seed initial governance audit & agent telemetry record
        conn.execute(
            """
            INSERT INTO audit_logs (
                id, client_id, actor_id, actor_role, action, resource_type,
                resource_id, consent_id, outcome, metadata_json, created_at
            ) VALUES (?, ?, 'sys_cfo_engine', 'SYSTEM', 'SYSTEM_SEED', 'database', ?, 'cons_acme_rm_01', 'SUCCESS', ?, ?)
            """,
            (
                "aud_seed_001",
                DEMO_CLIENT_ID,
                DEMO_CLIENT_ID,
                json.dumps({"accounts": 3, "transactions": len(txn_rows), "invoices": len(seeded_invoices)}),
                now_iso,
            ),
        )

    return True
