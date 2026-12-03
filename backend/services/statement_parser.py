"""Universal Bank Statement Importer ("Add Everything") supporting CSV, TSV, XLSX, XLS, and PDF."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import sqlite3
import xml.etree.ElementTree as ET
from datetime import date, datetime
from pathlib import Path
from typing import Any, Optional

import openpyxl
import pandas as pd
import pypdfium2 as pdfium
from bs4 import BeautifulSoup
from dateutil import parser as date_parser

from config import SUPPORTED_CURRENCIES
from db import tx
from models import (
    BatchStatus,
    FileFormat,
    ScalarValue,
    StagedTransactionRow,
    StatementBatchSummary,
    StatementParseResponse,
    SupportedCurrency,
    TransactionCategory,
    TransactionDirection,
)
from services.fx_service import get_rate_to_inr
from services.governance_service import ActorContext, ApiError, new_id, utcnow_iso

# Canonical header keywords used for preamble scanner
PREAMBLE_HEADER_KEYWORDS: tuple[str, ...] = (
    "date",
    "narration",
    "description",
    "particulars",
    "details",
    "debit",
    "credit",
    "withdrawal",
    "deposit",
    "amount",
    "balance",
    "ref",
    "utr",
    "chq",
    "value",
    "currency",
    "ccy",
    "remarks",
    "memo",
)

CORE_EXCLUDED_NORM_HEADERS: set[str] = {
    "txndate",
    "transactiondate",
    "trandate",
    "postingdate",
    "postdate",
    "date",
    "valuedate",
    "valdt",
    "valuedt",
    "narration",
    "description",
    "particulars",
    "transactiondetails",
    "txndetails",
    "details",
    "chqrefno",
    "chqno",
    "refno",
    "referenceno",
    "reference",
    "debit",
    "debitamount",
    "withdrawal",
    "withdrawalamt",
    "dramount",
    "paidout",
    "outflow",
    "credit",
    "creditamount",
    "deposit",
    "depositamt",
    "cramount",
    "paidin",
    "inflow",
    "amount",
    "txnamount",
    "transactionamount",
    "drcr",
    "type",
    "dc",
    "crdr",
    "currency",
    "ccy",
    "curr",
    "balance",
    "closingbalance",
    "runningbalance",
    "availbal",
    "counterparty",
    "payee",
    "beneficiary",
}

SUMMARY_PATTERNS: tuple[str, ...] = (
    "opening balance",
    "closing balance",
    "brought forward",
    "carried forward",
    "balance b/f",
    "balance c/f",
    "opening bal",
    "closing bal",
    "total debits",
    "total credits",
    "statement summary",
)


def _norm_header(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.strip().lower())


def _clean_scalar(val: Any) -> ScalarValue:
    if val is None:
        return None
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        if isinstance(val, float) and (pd.isna(val) or val != val):
            return None
        return val
    if isinstance(val, (datetime, date)):
        return val.strftime("%Y-%m-%d")
    s = str(val).strip()
    if s == "" or s.lower() in ("nan", "none", "nat", "null"):
        return None
    return s


def parse_amount(raw: Any) -> Optional[float]:
    """Parse formatted currency/amount string into float, preserving sign if parenthesized/minus."""
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        if isinstance(raw, float) and pd.isna(raw):
            return None
        return float(raw)
    s = str(raw).strip()
    if not s or s in ("-", "--", "N/A", "NA"):
        return None
    negative = False
    if s.startswith("(") and s.endswith(")"):
        negative = True
        s = s[1:-1]
    if s.upper().endswith("CR"):
        s = s[:-2].strip()
    elif s.upper().endswith("DR"):
        negative = True
        s = s[:-2].strip()
    s = re.sub(r"[^\d.\-+]", "", s)
    if not s or s in ("-", "+", "."):
        return None
    try:
        val = float(s)
        return -abs(val) if negative else val
    except ValueError:
        return None


def parse_date_iso(raw: Any, fallback_date: Optional[str] = None) -> tuple[str, Optional[str]]:
    """Normalize diverse bank date formats into YYYY-MM-DD, returning (iso_date, warning_if_any)."""
    if isinstance(raw, datetime):
        return raw.strftime("%Y-%m-%d"), None
    if isinstance(raw, date):
        return raw.isoformat(), None
    s = str(raw or "").strip()
    if not s:
        fb = fallback_date or date.today().isoformat()
        return fb, "Missing transaction date; defaulted to fallback date"

    # Explicit YYYY-MM-DD check first
    iso_m = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$", s)
    if iso_m:
        y, m, d = int(iso_m.group(1)), int(iso_m.group(2)), int(iso_m.group(3))
        try:
            return date(y, m, d).isoformat(), None
        except ValueError:
            pass

    # Explicit DD/MM/YYYY or DD-MM-YYYY (Indian bank default)
    dmy_m = re.match(r"^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$", s)
    if dmy_m:
        p1, p2, y_raw = int(dmy_m.group(1)), int(dmy_m.group(2)), int(dmy_m.group(3))
        y = y_raw + 2000 if y_raw < 100 else y_raw
        # If second part > 12, must be MM/DD/YYYY
        day, month = (p2, p1) if p2 > 12 and p1 <= 12 else (p1, p2)
        try:
            return date(y, month, day).isoformat(), None
        except ValueError:
            pass

    try:
        parsed = date_parser.parse(s, dayfirst=True, fuzzy=True)
        return parsed.strftime("%Y-%m-%d"), None
    except Exception:
        fb = fallback_date or date.today().isoformat()
        return fb, f"Could not parse date '{s}'; defaulted to {fb}"


def compute_dedup_fingerprint(
    client_id: str,
    account_id: str,
    txn_date: str,
    amount: float,
    direction: str,
    description: str,
) -> str:
    """Compute canonical 24-char SHA-256 fingerprint for duplicate detection."""
    norm_desc = re.sub(r"[^a-z0-9 ]", "", description.lower())
    norm_desc = re.sub(r"\s+", " ", norm_desc).strip()[:64]
    payload = f"{client_id}|{account_id}|{txn_date}|{amount:.2f}|{direction}|{norm_desc}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def infer_category(description: str, direction: str, currency: str = "INR") -> str:
    """Infer TransactionCategory from narration keywords, direction, and currency."""
    text = description.upper()
    if any(k in text for k in ("SALARY", "PAYROLL", "WAGES", "EPF", "PF CONTRIB")):
        return TransactionCategory.PAYROLL.value
    if any(k in text for k in ("GST", "TDS", "CHALLAN", "INCOME TAX", "ADVANCE TAX", "IGST", "CGST")):
        return TransactionCategory.TAX_GST.value
    if any(
        k in text
        for k in ("FREIGHT", "CARGO", "DHL", "FEDEX", "BLUEDART", "SHIPPING", "WTS ", "LOGISTICS", "PORT", "CUSTOMS")
    ):
        return TransactionCategory.LOGISTICS_FREIGHT.value
    if any(k in text for k in ("RENT", "LEASE", "ELECTRICITY", "UTILITY", "BESCOM", "BROADBAND", "AIRTEL")):
        return TransactionCategory.RENT_UTILITIES.value
    if any(k in text for k in ("BANK CHG", "BANK CHARGE", "SMS ALERT", "PROCESSING FEE", "SWIFT FEE", "WIRE FEE")):
        return TransactionCategory.BANK_CHARGES.value
    if any(k in text for k in ("EMI", "TERM LOAN", "OD INTEREST", "LOAN REPAY", "INTEREST DEBIT")):
        return TransactionCategory.LOAN_EMI.value
    if any(k in text for k in ("FX CONV", "EEFC CONV", "FOREX DEAL", "FX SETTLE")):
        return TransactionCategory.FX_CONVERSION.value
    if any(k in text for k in ("CAPEX", "MACHINERY", "EQUIPMENT", "SERVER", "WORKSTATION")):
        return TransactionCategory.CAPEX.value
    if any(k in text for k in ("EXPORT", "SWIFT", "EEFC", "INWARD REMIT", "FIRC", "AD CODE")):
        return (
            TransactionCategory.EXPORT_RECEIPT.value
            if direction == "credit"
            else TransactionCategory.SUPPLIER_PAYMENT.value
        )
    if direction == "credit":
        if currency != "INR":
            return TransactionCategory.EXPORT_RECEIPT.value
        return TransactionCategory.REVENUE_SALES.value
    if any(
        k in text
        for k in ("SUPPLIER", "VENDOR", "RAW MATERIAL", "SCREWFIX", "GRAINGER", "ORIA", "Q-FAC", "INV", "NEFT", "RTGS", "IMPS")
    ):
        return TransactionCategory.SUPPLIER_PAYMENT.value
    return TransactionCategory.OTHER_UNCATEGORIZED.value


def _extract_counterparty(description: str) -> Optional[str]:
    cleaned = re.sub(r"^(NEFT|RTGS|IMPS|UPI|SWIFT|ACH|POS|TRF|WIRE)\s*(CR|DR)?[-:/\s]*", "", description, flags=re.I)
    parts = [p.strip() for p in re.split(r"[-/|]+", cleaned) if p.strip()]
    if parts:
        candidate = parts[0]
        if len(candidate) >= 3 and not candidate.isdigit():
            return candidate[:60]
    return None


def _decode_bytes(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _detect_delimiter(sample_text: str, filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext == ".tsv":
        return "\t"
    lines = [ln for ln in sample_text.splitlines()[:30] if ln.strip()]
    joined = "\n".join(lines)
    try:
        dialect = csv.Sniffer().sniff(joined, delimiters=",\t;|")
        return dialect.delimiter
    except Exception:
        scores = {d: sum(ln.count(d) for ln in lines) for d in (",", "\t", ";", "|")}
        best = max(scores, key=lambda k: scores[k])
        return best if scores[best] > 0 else ","


def _score_header_row(rows: list[list[Any]]) -> tuple[int, int]:
    """Scan first 40 rows for maximum canonical bank statement header keyword hits."""
    best_idx = 0
    best_score = -1
    scan_limit = min(40, len(rows))
    for i in range(scan_limit):
        row = rows[i]
        non_empty = [str(c).strip() for c in row if c is not None and str(c).strip()]
        if len(non_empty) < 2:
            continue
        score = 0
        for cell in non_empty:
            low = cell.lower()
            for kw in PREAMBLE_HEADER_KEYWORDS:
                if kw in low:
                    score += 1
                    break
        if score > best_score:
            best_score = score
            best_idx = i
    return (best_idx if best_score >= 2 else 0), best_score


def _find_header_row_index(rows: list[list[Any]]) -> int:
    """Return the index of the best-scoring header row in the first 40 rows."""
    idx, _ = _score_header_row(rows)
    return idx


def _table_from_csv_tsv(raw_bytes: bytes, filename: str) -> tuple[list[str], list[list[Any]], list[str]]:
    text = _decode_bytes(raw_bytes)
    delim = _detect_delimiter(text, filename)
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    all_rows = [[cell.strip() for cell in r] for r in reader if any(c.strip() for c in r)]
    if not all_rows:
        return [], [], ["Uploaded CSV/TSV file contains no rows"]
    hdr_idx = _find_header_row_index(all_rows)
    headers = [h if h else f"Column_{i+1}" for i, h in enumerate(all_rows[hdr_idx])]
    data_rows = all_rows[hdr_idx + 1 :]
    warnings: list[str] = []
    if hdr_idx > 0:
        warnings.append(f"Skipped {hdr_idx} bank preamble metadata row(s) above header")
    return headers, data_rows, warnings


def _table_from_xlsx(raw_bytes: bytes) -> tuple[list[str], list[list[Any]], list[str]]:
    wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True, read_only=True)
    best_rows: list[list[Any]] = []
    best_hdr_idx = 0
    best_sheet_score = -2
    for name in wb.sheetnames:
        ws = wb[name]
        sheet_rows = [list(r) for r in ws.iter_rows(values_only=True)]
        non_empty = [r for r in sheet_rows if any(c is not None and str(c).strip() for c in r)]
        if len(non_empty) < 2:
            continue
        hdr_idx, score = _score_header_row(non_empty)
        if score > best_sheet_score:
            best_sheet_score = score
            best_hdr_idx = hdr_idx
            best_rows = non_empty
    wb.close()
    if not best_rows:
        return [], [], ["Uploaded XLSX workbook contains no non-empty sheets"]
    all_rows = best_rows
    hdr_idx = best_hdr_idx
    raw_hdr = all_rows[hdr_idx]
    headers = [str(h).strip() if h is not None and str(h).strip() else f"Column_{i+1}" for i, h in enumerate(raw_hdr)]
    # Trim trailing blank header columns if rows are shorter
    max_len = max(len(headers), max((len(r) for r in all_rows[hdr_idx + 1 :]), default=len(headers)))
    while len(headers) < max_len:
        headers.append(f"Column_{len(headers)+1}")
    warnings: list[str] = []
    if hdr_idx > 0:
        warnings.append(f"Skipped {hdr_idx} bank preamble metadata row(s) above header")
    return headers, all_rows[hdr_idx + 1 :], warnings


def _table_from_xls(raw_bytes: bytes, filename: str) -> tuple[list[str], list[list[Any]], list[str]]:
    warnings: list[str] = []
    # 1. Try xlrd via pandas if available
    try:
        df = pd.read_excel(io.BytesIO(raw_bytes), engine="xlrd", header=None)
        all_rows = df.values.tolist()
        non_empty = [r for r in all_rows if any(c is not None and not pd.isna(c) and str(c).strip() for c in r)]
        if non_empty:
            hdr_idx = _find_header_row_index(non_empty)
            headers = [
                str(h).strip() if h is not None and not pd.isna(h) and str(h).strip() else f"Column_{i+1}"
                for i, h in enumerate(non_empty[hdr_idx])
            ]
            return headers, non_empty[hdr_idx + 1 :], warnings
    except Exception:
        pass

    text = _decode_bytes(raw_bytes)
    low = text.lower()
    # 2. Disguised HTML table (.xls netbanking export)
    if "<table" in low or "<html" in low or "<tr" in low:
        soup = BeautifulSoup(text, "lxml")
        tables = soup.find_all("table")
        best_rows: list[list[str]] = []
        for tbl in tables:
            tbl_rows = [
                [c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])]
                for tr in tbl.find_all("tr")
            ]
            tbl_rows = [r for r in tbl_rows if any(r)]
            if len(tbl_rows) > len(best_rows):
                best_rows = tbl_rows
        if best_rows:
            hdr_idx = _find_header_row_index(best_rows)
            headers = [h if h else f"Column_{i+1}" for i, h in enumerate(best_rows[hdr_idx])]
            warnings.append("Parsed HTML-formatted .xls bank export")
            return headers, best_rows[hdr_idx + 1 :], warnings

    # 3. SpreadsheetML XML
    if "<workbook" in low or "<row" in low:
        try:
            root = ET.fromstring(text)
            xml_rows: list[list[str]] = []
            for elem in root.iter():
                if elem.tag.endswith("Row"):
                    row_vals: list[str] = []
                    for cell in elem:
                        if cell.tag.endswith("Cell"):
                            data_text = "".join(t.text or "" for t in cell.iter() if t.tag.endswith("Data"))
                            row_vals.append(data_text.strip())
                    if any(row_vals):
                        xml_rows.append(row_vals)
            if xml_rows:
                hdr_idx = _find_header_row_index(xml_rows)
                headers = [h if h else f"Column_{i+1}" for i, h in enumerate(xml_rows[hdr_idx])]
                warnings.append("Parsed SpreadsheetML XML .xls bank export")
                return headers, xml_rows[hdr_idx + 1 :], warnings
        except ET.ParseError:
            pass

    # 4. Disguised CSV/TSV
    warnings.append("Parsed delimited text inside .xls container")
    return _table_from_csv_tsv(raw_bytes, filename)


def _extract_pdf_statement_table(raw_bytes: bytes) -> tuple[FileFormat, list[str], list[list[Any]], list[str]]:
    """Extract statement rows from text PDF or scanned image PDF via pypdfium2 + RapidOCR/Tesseract."""
    from services.ocr_service import ocr_pil_image

    doc = pdfium.PdfDocument(raw_bytes)
    try:
        page_count = len(doc)
        warnings: list[str] = []

        embedded_pages: list[str] = []
        for i in range(page_count):
            page = doc[i]
            tp = page.get_textpage()
            try:
                embedded_pages.append(tp.get_text_range() or "")
            finally:
                tp.close()
                page.close()
        total_embedded_chars = sum(len(t.strip()) for t in embedded_pages)

        if total_embedded_chars >= 80 * max(1, page_count):
            file_format = FileFormat.PDF_TEXT
            raw_lines: list[str] = []
            for page_text in embedded_pages:
                raw_lines.extend(ln.strip() for ln in page_text.splitlines() if ln.strip())
            # Split lines by pipe, tab, or 2+ spaces
            split_rows: list[list[str]] = []
            for ln in raw_lines:
                if "\t" in ln:
                    cells = [c.strip() for c in ln.split("\t")]
                elif "|" in ln:
                    cells = [c.strip() for c in ln.split("|") if c.strip()]
                else:
                    cells = [c.strip() for c in re.split(r"\s{2,}", ln) if c.strip()]
                if cells:
                    split_rows.append(cells)

            hdr_idx = _find_header_row_index(split_rows)
            if len(split_rows) > hdr_idx and len(split_rows[hdr_idx]) >= 3:
                headers = split_rows[hdr_idx]
                data_rows = _coalesce_or_parse_pdf_rows(headers, split_rows[hdr_idx + 1 :])
                return file_format, headers, data_rows, warnings

            # Fallback: regex date-anchored line parser for single-space PDF text
            return file_format, *(_parse_unstructured_pdf_lines(raw_lines, warnings))

        # Scanned / Image PDF -> PDF_OCR with bounding box clustering
        file_format = FileFormat.PDF_OCR
        clustered_rows: list[list[tuple[float, str]]] = []
        for i in range(page_count):
            page = doc[i]
            try:
                pil_img = page.render(scale=2.0).to_pil()
            finally:
                page.close()
            ocr_items, _engine, _conf, page_lines = ocr_pil_image(pil_img)
            if ocr_items:
                # Cluster by y_center within +-10px
                boxes_with_pos: list[tuple[float, float, str]] = []
                for box, text, _score in ocr_items:
                    xs = [pt[0] for pt in box]
                    ys = [pt[1] for pt in box]
                    x_min = float(min(xs))
                    y_center = float(sum(ys) / len(ys))
                    boxes_with_pos.append((y_center, x_min, text.strip()))
                boxes_with_pos.sort(key=lambda item: (item[0], item[1]))
                current_y: Optional[float] = None
                current_row: list[tuple[float, str]] = []
                for yc, xm, txt in boxes_with_pos:
                    if not txt:
                        continue
                    if current_y is None or abs(yc - current_y) <= 12.0:
                        current_row.append((xm, txt))
                        if current_y is None:
                            current_y = yc
                    else:
                        current_row.sort(key=lambda t: t[0])
                        clustered_rows.append(current_row)
                        current_row = [(xm, txt)]
                        current_y = yc
                if current_row:
                    current_row.sort(key=lambda t: t[0])
                    clustered_rows.append(current_row)
            elif page_lines:
                for ln in page_lines:
                    clustered_rows.append([(0.0, ln)])

        # Convert clustered rows to string rows for header detection
        str_rows = [[txt for _, txt in r] for r in clustered_rows]
        hdr_idx = _find_header_row_index(str_rows)
        if clustered_rows and len(clustered_rows[hdr_idx]) >= 3:
            header_row = clustered_rows[hdr_idx]
            headers = [txt for _, txt in header_row]
            col_xs = [xm for xm, _ in header_row]
            aligned_rows: list[list[Any]] = []
            for r in clustered_rows[hdr_idx + 1 :]:
                row_cells = [""] * len(headers)
                for xm, txt in r:
                    nearest = min(range(len(col_xs)), key=lambda idx: abs(col_xs[idx] - xm))
                    row_cells[nearest] = f"{row_cells[nearest]} {txt}".strip() if row_cells[nearest] else txt
                if any(row_cells):
                    aligned_rows.append(row_cells)
            data_rows = _coalesce_or_parse_pdf_rows(headers, aligned_rows)
            if data_rows:
                return file_format, headers, data_rows, warnings

        flat_lines = [" ".join(txt for _, txt in r) for r in clustered_rows]
        headers, data_rows, warnings = _parse_unstructured_pdf_lines(flat_lines, warnings)
        return file_format, headers, data_rows, warnings
    finally:
        doc.close()


def _coalesce_or_parse_pdf_rows(headers: list[str], rows: list[list[Any]]) -> list[list[Any]]:
    """Keep rows aligned to headers, merging continuation narration lines when date/amount are empty."""
    cleaned: list[list[Any]] = []
    date_re = re.compile(r"\b(\d{4}-\d{2}-\d{2}|\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{1,2}-[A-Za-z]{3}-\d{2,4})\b")
    for r in rows:
        padded = list(r) + [""] * max(0, len(headers) - len(r))
        padded = padded[: len(headers)]
        joined = " ".join(str(c) for c in padded if c).strip()
        if not joined:
            continue
        has_date = bool(date_re.search(str(padded[0]))) or bool(date_re.search(joined))
        has_num = any(parse_amount(c) is not None for c in padded[1:])
        if not has_date and not has_num and cleaned and len(padded) > 1:
            # Multi-line narration continuation
            desc_idx = 1 if len(cleaned[-1]) > 1 else 0
            cleaned[-1][desc_idx] = f"{cleaned[-1][desc_idx]} {joined}".strip()
        else:
            cleaned.append(padded)
    return cleaned


def _parse_unstructured_pdf_lines(
    lines: list[str],
    warnings: list[str],
) -> tuple[list[str], list[list[Any]], list[str]]:
    """Parse date-anchored transaction lines from unstructured PDF text."""
    headers = ["Txn Date", "Narration", "Debit", "Credit", "Balance"]
    date_re = re.compile(r"^(\d{4}-\d{2}-\d{2}|\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{1,2}-[A-Za-z]{3}-\d{2,4})\b")
    rows: list[list[Any]] = []
    for ln in lines:
        low = ln.lower()
        if any(p in low for p in SUMMARY_PATTERNS):
            nums = re.findall(r"[\d,]+\.\d{2}", ln)
            rows.append(["", ln, "", "", nums[-1] if nums else ""])
            continue
        m = date_re.match(ln)
        if m:
            dt_str = m.group(1)
            rest = ln[m.end() :].strip()
            nums = re.findall(r"[-+]?[\d,]+\.\d{2}(?:\s*(?:CR|DR))?", rest, flags=re.I)
            desc = re.sub(r"[-+]?[\d,]+\.\d{2}(?:\s*(?:CR|DR))?", "", rest, flags=re.I).strip()
            debit = ""
            credit = ""
            bal = ""
            if len(nums) >= 2:
                amt_token = nums[0]
                bal = nums[-1]
                if "CR" in amt_token.upper() or any(w in desc.upper() for w in ("CR", "CREDIT", "DEPOSIT", "EXPORT", "RECEIPT")):
                    credit = amt_token
                else:
                    debit = amt_token
            elif len(nums) == 1:
                amt_token = nums[0]
                if "CR" in amt_token.upper() or any(w in desc.upper() for w in ("CR", "CREDIT", "DEPOSIT", "EXPORT", "RECEIPT")):
                    credit = amt_token
                else:
                    debit = amt_token
            rows.append([dt_str, desc or ln, debit, credit, bal])
    if not rows:
        warnings.append("PDF contained no recognizable tabular transaction rows")
    return headers, rows, warnings


def _map_columns(headers: list[str]) -> dict[str, int]:
    """Map canonical financial column roles to column indexes in detected_columns."""
    mapping: dict[str, int] = {}
    alias_priority: list[tuple[str, tuple[str, ...]]] = [
        ("txn_date", ("txndate", "transactiondate", "trandate", "postingdate", "postdate", "date")),
        ("value_date", ("valuedate", "valdt", "valuedt")),
        ("description", ("narration", "description", "particulars", "transactiondetails", "txndetails", "details", "remarks", "memo")),
        ("counterparty", ("counterparty", "payee", "beneficiary")),
        ("reference_no", ("chqrefno", "chqno", "refno", "referenceno", "reference", "utrnumber", "utr", "cheque", "txnid")),
        ("debit", ("debit", "debitamount", "withdrawal", "withdrawalamt", "dramount", "paidout", "outflow")),
        ("credit", ("credit", "creditamount", "deposit", "depositamt", "cramount", "paidin", "inflow")),
        ("amount", ("amount", "txnamount", "transactionamount")),
        ("dr_cr", ("drcr", "type", "dc", "crdr")),
        ("currency", ("currency", "ccy", "curr")),
        ("balance", ("balance", "closingbalance", "runningbalance", "availbal")),
    ]
    used_indices: set[int] = set()
    normed = [_norm_header(h) for h in headers]

    for field, aliases in alias_priority:
        # Exact match pass first
        matched_idx: Optional[int] = None
        for alias in aliases:
            for idx, nh in enumerate(normed):
                if idx in used_indices:
                    continue
                if nh == alias:
                    matched_idx = idx
                    break
            if matched_idx is not None:
                break
        # Substring fallback pass
        if matched_idx is None:
            for alias in aliases:
                if len(alias) < 4:
                    continue
                for idx, nh in enumerate(normed):
                    if idx in used_indices:
                        continue
                    if alias in nh:
                        matched_idx = idx
                        break
                if matched_idx is not None:
                    break
        if matched_idx is not None:
            mapping[field] = matched_idx
            used_indices.add(matched_idx)

    return mapping


def _find_open_invoice_suggestions(
    conn: sqlite3.Connection,
    client_id: str,
) -> list[sqlite3.Row]:
    return conn.execute(
        """
        SELECT id, invoice_number, po_number, counterparty_name, direction, currency,
               gross_amount, signed_amount, signed_amount_inr, paid_amount
        FROM invoices
        WHERE client_id = ? AND status IN ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')
        """,
        (client_id,),
    ).fetchall()


def _suggest_invoice_match(
    description: str,
    reference_no: Optional[str],
    direction: str,
    amount: float,
    amount_inr: float,
    currency: str,
    open_invoices: list[sqlite3.Row],
) -> tuple[Optional[str], Optional[str], Optional[float]]:
    if amount <= 0 or not open_invoices:
        return None, None, None

    expected_inv_dir = "RECEIVABLE" if direction == "credit" else "PAYABLE"
    haystack = f"{description} {reference_no or ''}".upper()
    best_match: Optional[tuple[str, str, float]] = None

    for inv in open_invoices:
        if inv["direction"] != expected_inv_dir:
            continue
        inv_num = str(inv["invoice_number"] or "").strip()
        po_num = str(inv["po_number"] or "").strip()
        remaining = max(0.0, float(inv["gross_amount"]) - float(inv["paid_amount"]))
        if remaining <= 0:
            continue

        score = 0.0
        if inv_num and len(inv_num) >= 4 and inv_num.upper() in haystack:
            score = 0.96
        elif po_num and len(po_num) >= 4 and po_num.upper() in haystack:
            score = 0.90
        else:
            same_ccy_diff = abs(amount - remaining) / max(remaining, 1e-6) if inv["currency"] == currency else 1.0
            inr_rem = abs(float(inv["signed_amount_inr"])) * (remaining / max(float(inv["gross_amount"]), 1e-6))
            inr_diff = abs(amount_inr - inr_rem) / max(inr_rem, 1e-6)

            cp_tokens = [t for t in re.split(r"[^A-Z0-9]+", str(inv["counterparty_name"]).upper()) if len(t) >= 3]
            token_hits = sum(1 for t in cp_tokens if t in haystack)

            if same_ccy_diff <= 0.015:
                score = 0.88 if token_hits > 0 else 0.78
            elif inr_diff <= 0.03 and token_hits > 0:
                score = 0.82

        if score >= 0.75 and (best_match is None or score > best_match[2]):
            best_match = (inv["id"], inv_num, round(score, 2))

    return best_match if best_match else (None, None, None)


def _load_existing_fingerprints(
    conn: sqlite3.Connection,
    client_id: str,
    account_id: str,
) -> tuple[dict[str, str], dict[tuple[str, float], str]]:
    rows = conn.execute(
        """
        SELECT id, dedup_fingerprint, reference_no, amount
        FROM bank_transactions
        WHERE client_id = ? AND account_id = ?
        """,
        (client_id, account_id),
    ).fetchall()
    by_fp: dict[str, str] = {}
    by_ref_amt: dict[tuple[str, float], str] = {}
    for r in rows:
        by_fp[r["dedup_fingerprint"]] = r["id"]
        if r["reference_no"]:
            by_ref_amt[(str(r["reference_no"]).strip().upper(), round(float(r["amount"]), 2))] = r["id"]
    return by_fp, by_ref_amt


def parse_and_stage_statement(
    conn: sqlite3.Connection,
    *,
    raw_bytes: bytes,
    filename: str,
    client_id: str,
    account_id: str,
    default_currency: Optional[str],
    actor: ActorContext,
) -> StatementParseResponse:
    """Parse any bank statement format, preserve 100% of columns & rows, detect duplicates, and stage."""
    acc = conn.execute(
        "SELECT id, currency FROM accounts WHERE id = ? AND client_id = ?",
        (account_id, client_id),
    ).fetchone()
    if not acc:
        raise ApiError(
            status_code=404,
            code="ACCOUNT_NOT_FOUND",
            message=f"Account '{account_id}' not found for client '{client_id}'.",
            request_id=actor.request_id,
        )

    acct_ccy = (default_currency or acc["currency"] or "INR").upper()
    if acct_ccy not in SUPPORTED_CURRENCIES:
        acct_ccy = "INR"

    ext = Path(filename).suffix.lower()
    if ext == ".csv":
        file_format = FileFormat.CSV
        headers, data_rows, file_warnings = _table_from_csv_tsv(raw_bytes, filename)
    elif ext == ".tsv":
        file_format = FileFormat.TSV
        headers, data_rows, file_warnings = _table_from_csv_tsv(raw_bytes, filename)
    elif ext == ".xlsx":
        file_format = FileFormat.XLSX
        headers, data_rows, file_warnings = _table_from_xlsx(raw_bytes)
    elif ext == ".xls":
        file_format = FileFormat.XLS
        headers, data_rows, file_warnings = _table_from_xls(raw_bytes, filename)
    elif ext == ".pdf":
        file_format, headers, data_rows, file_warnings = _extract_pdf_statement_table(raw_bytes)
    else:
        raise ApiError(
            status_code=400,
            code="UNSUPPORTED_FILE_FORMAT",
            message=f"Unsupported statement extension '{ext}'. Use .csv, .tsv, .xlsx, .xls, or .pdf.",
            request_id=actor.request_id,
        )

    col_map = _map_columns(headers)
    mapped_indices = set(col_map.values())
    existing_fp, existing_ref = _load_existing_fingerprints(conn, client_id, account_id)
    open_invoices = _find_open_invoice_suggestions(conn, client_id)

    staged_rows: list[StagedTransactionRow] = []
    seen_in_file: dict[str, str] = {}
    dup_count = 0
    last_good_date = date.today().isoformat()

    for idx, raw_row in enumerate(data_rows):
        if not any(c is not None and str(c).strip() for c in raw_row):
            continue

        row_vals = list(raw_row) + [None] * max(0, len(headers) - len(raw_row))
        row_warnings: list[str] = []

        # Extract canonical fields
        raw_date = row_vals[col_map["txn_date"]] if "txn_date" in col_map else None
        raw_val_date = row_vals[col_map["value_date"]] if "value_date" in col_map else None
        raw_desc = row_vals[col_map["description"]] if "description" in col_map else None
        raw_cp = row_vals[col_map["counterparty"]] if "counterparty" in col_map else None
        raw_ref = row_vals[col_map["reference_no"]] if "reference_no" in col_map else None
        raw_debit = row_vals[col_map["debit"]] if "debit" in col_map else None
        raw_credit = row_vals[col_map["credit"]] if "credit" in col_map else None
        raw_amount = row_vals[col_map["amount"]] if "amount" in col_map else None
        raw_drcr = row_vals[col_map["dr_cr"]] if "dr_cr" in col_map else None
        raw_ccy = row_vals[col_map["currency"]] if "currency" in col_map else None
        raw_bal = row_vals[col_map["balance"]] if "balance" in col_map else None

        desc_str = str(_clean_scalar(raw_desc) or "").strip()
        if not desc_str:
            desc_str = "Bank statement entry (blank narration)"
            row_warnings.append("Missing narration; placeholder applied")

        low_desc = desc_str.lower()
        is_summary = any(pat in low_desc for pat in SUMMARY_PATTERNS)

        txn_date_iso, date_warn = parse_date_iso(raw_date, fallback_date=last_good_date)
        if not is_summary and date_warn:
            row_warnings.append(date_warn)
        elif not date_warn:
            last_good_date = txn_date_iso

        val_date_iso: Optional[str] = None
        if _clean_scalar(raw_val_date) is not None:
            vd, _ = parse_date_iso(raw_val_date, fallback_date=txn_date_iso)
            val_date_iso = vd

        ccy_str = str(_clean_scalar(raw_ccy) or acct_ccy).upper()
        if ccy_str not in SUPPORTED_CURRENCIES:
            row_warnings.append(f"Unsupported currency '{ccy_str}'; defaulted to {acct_ccy}")
            ccy_str = acct_ccy

        debit_val = parse_amount(raw_debit)
        credit_val = parse_amount(raw_credit)
        amt_val = parse_amount(raw_amount)
        bal_val = parse_amount(raw_bal)

        direction = TransactionDirection.debit
        amount = 0.0
        if credit_val is not None and credit_val > 0 and (debit_val is None or debit_val == 0):
            direction = TransactionDirection.credit
            amount = abs(credit_val)
        elif debit_val is not None and debit_val > 0 and (credit_val is None or credit_val == 0):
            direction = TransactionDirection.debit
            amount = abs(debit_val)
        elif debit_val is not None and debit_val != 0 and credit_val is not None and credit_val != 0:
            if abs(credit_val) >= abs(debit_val):
                direction = TransactionDirection.credit
                amount = abs(credit_val)
            else:
                direction = TransactionDirection.debit
                amount = abs(debit_val)
        elif amt_val is not None:
            drcr_str = str(_clean_scalar(raw_drcr) or "").strip().upper()
            if drcr_str in ("CR", "CREDIT", "C", "INFLOW", "DEPOSIT"):
                direction = TransactionDirection.credit
            elif drcr_str in ("DR", "DEBIT", "D", "OUTFLOW", "WITHDRAWAL"):
                direction = TransactionDirection.debit
            elif amt_val > 0 and not drcr_str and any(k in low_desc for k in ("cr", "credit", "deposit", "export", "receipt")):
                direction = TransactionDirection.credit
            elif amt_val < 0:
                direction = TransactionDirection.debit
            amount = abs(amt_val)
        elif is_summary and bal_val is not None:
            direction = TransactionDirection.credit
            amount = abs(bal_val)
        else:
            if not is_summary:
                row_warnings.append("Missing transaction amount; defaulted to 0.00")

        if is_summary:
            row_warnings.append("Summary/Balance row detected")

        fx_rate = get_rate_to_inr(conn, ccy_str)
        amount_inr = round(amount * fx_rate, 2)

        ref_str = str(_clean_scalar(raw_ref)) if _clean_scalar(raw_ref) is not None else None
        cp_str = str(_clean_scalar(raw_cp)) if _clean_scalar(raw_cp) is not None else _extract_counterparty(desc_str)

        # Preserve EVERY unmapped / extended column in raw_extra_columns (Zero Column Loss!)
        raw_extra: dict[str, ScalarValue] = {}
        for c_idx, h_name in enumerate(headers):
            nh = _norm_header(h_name)
            is_mapped_primary = c_idx in mapped_indices
            if not is_mapped_primary or nh not in CORE_EXCLUDED_NORM_HEADERS:
                raw_extra[h_name] = _clean_scalar(row_vals[c_idx])

        fp = compute_dedup_fingerprint(client_id, account_id, txn_date_iso, amount, direction.value, desc_str)
        dup_id: Optional[str] = None
        dup_reason: Optional[str] = None
        if not is_summary:
            if fp in existing_fp:
                dup_id = existing_fp[fp]
                dup_reason = "Matches existing transaction on date, amount, and narration/ref"
            elif ref_str and (ref_str.strip().upper(), round(amount, 2)) in existing_ref:
                dup_id = existing_ref[(ref_str.strip().upper(), round(amount, 2))]
                dup_reason = f"Matches existing transaction reference {ref_str} and amount"
            elif fp in seen_in_file:
                dup_id = seen_in_file[fp]
                dup_reason = "Duplicate of an earlier row in this uploaded statement"

        is_dup = dup_id is not None
        if is_dup:
            dup_count += 1
        elif not is_summary:
            seen_in_file[fp] = f"stg_{idx + 1:04d}"

        category = infer_category(desc_str, direction.value, ccy_str)
        inv_id, inv_num, inv_conf = (
            (None, None, None)
            if is_summary
            else _suggest_invoice_match(desc_str, ref_str, direction.value, amount, amount_inr, ccy_str, open_invoices)
        )

        staged_rows.append(
            StagedTransactionRow(
                staging_row_id=f"stg_{len(staged_rows) + 1:04d}",
                source_row_index=idx,
                is_user_added=False,
                selected=not is_summary,  # NEVER drop summary or duplicate rows; duplicates remain selected=True!
                row_kind="SUMMARY" if is_summary else "TRANSACTION",
                txn_date=txn_date_iso,
                value_date=val_date_iso,
                description=desc_str,
                counterparty=cp_str,
                reference_no=ref_str,
                direction=direction,
                amount=round(amount, 2),
                currency=SupportedCurrency(ccy_str),
                fx_rate_to_inr=round(fx_rate, 4),
                amount_inr=amount_inr,
                running_balance=round(bal_val, 2) if bal_val is not None else None,
                category=category,
                matched_invoice_id=inv_id,
                matched_invoice_number=inv_num,
                match_confidence=inv_conf,
                is_potential_duplicate=is_dup,
                duplicate_of_txn_id=dup_id,
                duplicate_reason=dup_reason,
                raw_extra_columns=raw_extra,
                custom_tags=[],
                custom_metadata={},
                validation_warnings=row_warnings,
            )
        )

    batch_id = new_id("batch")
    now_iso = utcnow_iso()
    with tx(conn):
        conn.execute(
            """
            INSERT INTO bank_statements_batches (
                id, client_id, account_id, filename, file_format, status,
                detected_columns_json, total_rows_parsed, potential_duplicates_count,
                committed_rows_count, staged_payload_json, warnings_json,
                uploaded_by, created_at, committed_at
            ) VALUES (?, ?, ?, ?, ?, 'STAGED', ?, ?, ?, 0, ?, ?, ?, ?, NULL)
            """,
            (
                batch_id,
                client_id,
                account_id,
                filename,
                file_format.value,
                json.dumps(headers),
                len(staged_rows),
                dup_count,
                json.dumps([r.model_dump() for r in staged_rows]),
                json.dumps(file_warnings),
                actor.actor_id,
                now_iso,
            ),
        )

    return StatementParseResponse(
        batch_id=batch_id,
        client_id=client_id,
        account_id=account_id,
        filename=filename,
        file_format=file_format,
        detected_columns=headers,
        total_rows_parsed=len(staged_rows),
        potential_duplicates_count=dup_count,
        warnings=file_warnings,
        rows=staged_rows,
    )


def generate_sample_statement(
    conn: sqlite3.Connection,
    *,
    client_id: str,
    account_id: str,
    actor: ActorContext,
) -> StatementParseResponse:
    """Generate a rich 10-row multi-currency sample statement (INR, USD, EUR, GBP) with duplicate & invoice match."""
    acc = conn.execute(
        "SELECT id, currency FROM accounts WHERE id = ? AND client_id = ?",
        (account_id, client_id),
    ).fetchone()
    if not acc:
        raise ApiError(
            status_code=404,
            code="ACCOUNT_NOT_FOUND",
            message=f"Account '{account_id}' not found for client '{client_id}'.",
            request_id=actor.request_id,
        )

    existing_fp, existing_ref = _load_existing_fingerprints(conn, client_id, account_id)
    open_invoices = _find_open_invoice_suggestions(conn, client_id)

    # Pick an existing ledger row to produce 1 realistic potential duplicate
    existing_txn = conn.execute(
        """
        SELECT id, txn_date, description, counterparty, reference_no, direction, amount, currency
        FROM bank_transactions
        WHERE client_id = ? AND account_id = ?
        ORDER BY txn_date DESC
        LIMIT 1
        """,
        (client_id, account_id),
    ).fetchone()

    # Pick an open receivable invoice (prefer INV-2026-089 or first open receivable)
    target_ar = None
    for inv in open_invoices:
        if inv["direction"] == "RECEIVABLE":
            target_ar = inv
            if "089" in str(inv["invoice_number"]):
                break

    inv_num = target_ar["invoice_number"] if target_ar else "INV-2026-089"
    inv_ccy = target_ar["currency"] if target_ar else "USD"
    inv_amt = round(float(target_ar["gross_amount"]) - float(target_ar["paid_amount"]), 2) if target_ar else 4540.0
    inv_cp = target_ar["counterparty_name"] if target_ar else "UPL Europe Ltd"

    headers = [
        "Txn Date",
        "Value Date",
        "Narration",
        "Chq./Ref.No.",
        "Debit",
        "Credit",
        "Currency",
        "Balance",
        "UTR_Number",
        "Branch_Code",
        "SWIFT_BIC",
        "Cost_Center",
        "Remarks",
    ]

    sample_specs: list[dict[str, Any]] = [
        {
            "txn_date": "2026-12-01",
            "description": f"SWIFT INWARD REMITTANCE {inv_cp.upper()} REF {inv_num}",
            "counterparty": inv_cp,
            "reference_no": "UTR2026120100182",
            "direction": "credit",
            "amount": inv_amt,
            "currency": inv_ccy,
            "utr": "UTR2026120100182",
            "branch": "MUM-FORT-04",
            "swift": "HDFCINBBXXX",
            "cc": "EXPORT-EU",
            "remarks": f"Settlement against {inv_num}",
        },
        {
            "txn_date": "2026-12-01",
            "description": "SWIFT EXPORT RECEIPT-NORDIC AGRO GMBH",
            "counterparty": "Nordic Agro GmbH",
            "reference_no": "UTR2026120100205",
            "direction": "credit",
            "amount": 6800.00,
            "currency": "EUR",
            "utr": "UTR2026120100205",
            "branch": "MUM-FORT-04",
            "swift": "DEUTDEFFXXX",
            "cc": "EXPORT-DE",
            "remarks": "Q4 crop protection consignment",
        },
        {
            "txn_date": "2026-11-30",
            "description": "SWIFT UK TRADE SETTLEMENT-THAMES VALLEY DISTRIB",
            "counterparty": "Thames Valley Distributors Ltd",
            "reference_no": "UTR2026113000419",
            "direction": "credit",
            "amount": 3250.00,
            "currency": "GBP",
            "utr": "UTR2026113000419",
            "branch": "MUM-FORT-04",
            "swift": "BARCGB22XXX",
            "cc": "EXPORT-UK",
            "remarks": "GSP export proceeds",
        },
        {
            "txn_date": "2026-11-30",
            "description": "NEFT CR-BHARAT SEEDS COOP DOMESTIC ORDER",
            "counterparty": "Bharat Seeds Coop",
            "reference_no": "HDFCR5202611309921",
            "direction": "credit",
            "amount": 285000.00,
            "currency": "INR",
            "utr": "HDFCR5202611309921",
            "branch": "MUM-FORT-04",
            "swift": None,
            "cc": "DOM-WEST",
            "remarks": "Rabi season bulk dispatch",
        },
        {
            "txn_date": "2026-11-29",
            "description": "PAYROLL BATCH-NOV 2026 STAFF SALARIES",
            "counterparty": "Acme Payroll Clearing",
            "reference_no": "SAL202611290001",
            "direction": "debit",
            "amount": 420000.00,
            "currency": "INR",
            "utr": "HDFCSAL2026112901",
            "branch": "MUM-FORT-04",
            "swift": None,
            "cc": "HR-PAYROLL",
            "remarks": "18 permanent + 6 plant staff",
        },
        {
            "txn_date": "2026-11-28",
            "description": "GST PORTAL CHALLAN PMT-GSTR3B NOV",
            "counterparty": "CBIC GSTN Portal",
            "reference_no": "CPIN261128004412",
            "direction": "debit",
            "amount": 185000.00,
            "currency": "INR",
            "utr": "CPIN261128004412",
            "branch": "MUM-FORT-04",
            "swift": None,
            "cc": "TAX-COMPLIANCE",
            "remarks": "Monthly GST liability settlement",
        },
        {
            "txn_date": "2026-11-27",
            "description": "RTGS DR-MAERSK LOGISTICS CONTAINER FREIGHT",
            "counterparty": "Maersk Line India",
            "reference_no": "UTR2026112700788",
            "direction": "debit",
            "amount": 94500.00,
            "currency": "INR",
            "utr": "UTR2026112700788",
            "branch": "JNPT-NHAVA",
            "swift": None,
            "cc": "LOGISTICS-EXP",
            "remarks": "2x20ft Reefer Nhava Sheva to Felixstowe",
        },
        {
            "txn_date": "2026-11-26",
            "description": "UPI DR-INDUS PACKAGING CORRUGATED BOXES",
            "counterparty": "Indus Packaging Pvt Ltd",
            "reference_no": "UPI633198442011",
            "direction": "debit",
            "amount": 48200.00,
            "currency": "INR",
            "utr": "UPI633198442011",
            "branch": "PUNE-MIDC",
            "swift": None,
            "cc": "PROCUREMENT",
            "remarks": "Export grade 5-ply cartons",
        },
        {
            "txn_date": "2026-11-25",
            "description": "SWIFT WIRE FEE & FX CONVERSION CHARGES",
            "counterparty": "HDFC Treasury Desk",
            "reference_no": "CHG202611250082",
            "direction": "debit",
            "amount": 3250.00,
            "currency": "INR",
            "utr": "CHG202611250082",
            "branch": "MUM-FORT-04",
            "swift": "HDFCINBBXXX",
            "cc": "TREASURY-OPS",
            "remarks": "AD Bank inward remittance fee + GST",
        },
    ]

    # Row 10: intentional potential duplicate matching existing transaction
    if existing_txn:
        sample_specs.append(
            {
                "txn_date": existing_txn["txn_date"],
                "description": existing_txn["description"],
                "counterparty": existing_txn["counterparty"],
                "reference_no": existing_txn["reference_no"] or "DUP-REF-001",
                "direction": existing_txn["direction"],
                "amount": float(existing_txn["amount"]),
                "currency": existing_txn["currency"],
                "utr": existing_txn["reference_no"] or "DUP-UTR-001",
                "branch": "MUM-FORT-04",
                "swift": None,
                "cc": "VERIFICATION",
                "remarks": "Potential duplicate entry included for Add Everything review",
            }
        )
    else:
        sample_specs.append(
            {
                "txn_date": "2026-11-24",
                "description": "NEFT DR-SUPREME AGRO CHEMICALS RAW MATERIAL",
                "counterparty": "Supreme Agro Chemicals",
                "reference_no": "UTR2026112400111",
                "direction": "debit",
                "amount": 112000.00,
                "currency": "INR",
                "utr": "UTR2026112400111",
                "branch": "MUM-FORT-04",
                "swift": None,
                "cc": "PROCUREMENT",
                "remarks": "Batch RM-992",
            }
        )

    running_bal = 1250000.0
    staged_rows: list[StagedTransactionRow] = []
    dup_count = 0

    for idx, spec in enumerate(sample_specs):
        ccy = spec["currency"]
        amt = float(spec["amount"])
        direction = TransactionDirection(spec["direction"])
        fx_rate = get_rate_to_inr(conn, ccy)
        amt_inr = round(amt * fx_rate, 2)
        running_bal += amt_inr if direction == TransactionDirection.credit else -amt_inr

        fp = compute_dedup_fingerprint(
            client_id, account_id, spec["txn_date"], amt, direction.value, spec["description"]
        )
        dup_id = existing_fp.get(fp)
        if not dup_id and spec["reference_no"]:
            dup_id = existing_ref.get((spec["reference_no"].strip().upper(), round(amt, 2)))
        dup_reason = (
            "Matches existing transaction on date, amount, and narration/ref" if dup_id else None
        )
        if dup_id:
            dup_count += 1

        inv_id, inv_num_match, inv_conf = _suggest_invoice_match(
            spec["description"],
            spec["reference_no"],
            direction.value,
            amt,
            amt_inr,
            ccy,
            open_invoices,
        )

        staged_rows.append(
            StagedTransactionRow(
                staging_row_id=f"stg_{idx + 1:04d}",
                source_row_index=idx,
                is_user_added=False,
                selected=True,
                row_kind="TRANSACTION",
                txn_date=spec["txn_date"],
                value_date=spec["txn_date"],
                description=spec["description"],
                counterparty=spec["counterparty"],
                reference_no=spec["reference_no"],
                direction=direction,
                amount=round(amt, 2),
                currency=SupportedCurrency(ccy),
                fx_rate_to_inr=round(fx_rate, 4),
                amount_inr=amt_inr,
                running_balance=round(running_bal, 2),
                category=infer_category(spec["description"], direction.value, ccy),
                matched_invoice_id=inv_id,
                matched_invoice_number=inv_num_match,
                match_confidence=inv_conf,
                is_potential_duplicate=dup_id is not None,
                duplicate_of_txn_id=dup_id,
                duplicate_reason=dup_reason,
                raw_extra_columns={
                    "UTR_Number": spec["utr"],
                    "Branch_Code": spec["branch"],
                    "SWIFT_BIC": spec["swift"],
                    "Cost_Center": spec["cc"],
                    "Remarks": spec["remarks"],
                },
                custom_tags=[],
                custom_metadata={},
                validation_warnings=[],
            )
        )

    batch_id = new_id("batch")
    now_iso = utcnow_iso()
    filename = f"sample_multicurrency_{date.today().strftime('%Y%m%d')}.csv"

    with tx(conn):
        conn.execute(
            """
            INSERT INTO bank_statements_batches (
                id, client_id, account_id, filename, file_format, status,
                detected_columns_json, total_rows_parsed, potential_duplicates_count,
                committed_rows_count, staged_payload_json, warnings_json,
                uploaded_by, created_at, committed_at
            ) VALUES (?, ?, ?, ?, 'SAMPLE_GENERATED', 'STAGED', ?, ?, ?, 0, ?, '[]', ?, ?, NULL)
            """,
            (
                batch_id,
                client_id,
                account_id,
                filename,
                json.dumps(headers),
                len(staged_rows),
                dup_count,
                json.dumps([r.model_dump() for r in staged_rows]),
                actor.actor_id,
                now_iso,
            ),
        )

    return StatementParseResponse(
        batch_id=batch_id,
        client_id=client_id,
        account_id=account_id,
        filename=filename,
        file_format=FileFormat.SAMPLE_GENERATED,
        detected_columns=headers,
        total_rows_parsed=len(staged_rows),
        potential_duplicates_count=dup_count,
        warnings=[],
        rows=staged_rows,
    )


def list_statement_batches(conn: sqlite3.Connection, client_id: str) -> list[StatementBatchSummary]:
    """Return statement batch upload history for a client."""
    rows = conn.execute(
        """
        SELECT id, client_id, account_id, filename, file_format, status,
               detected_columns_json, total_rows_parsed, potential_duplicates_count,
               committed_rows_count, warnings_json, uploaded_by, created_at, committed_at
        FROM bank_statements_batches
        WHERE client_id = ?
        ORDER BY created_at DESC, rowid DESC
        """,
        (client_id,),
    ).fetchall()
    return [
        StatementBatchSummary(
            id=r["id"],
            client_id=r["client_id"],
            account_id=r["account_id"],
            filename=r["filename"],
            file_format=FileFormat(r["file_format"]),
            status=BatchStatus(r["status"]),
            detected_columns=json.loads(r["detected_columns_json"] or "[]"),
            total_rows_parsed=r["total_rows_parsed"],
            potential_duplicates_count=r["potential_duplicates_count"],
            committed_rows_count=r["committed_rows_count"],
            warnings=json.loads(r["warnings_json"] or "[]"),
            uploaded_by=r["uploaded_by"],
            created_at=r["created_at"],
            committed_at=r["committed_at"],
        )
        for r in rows
    ]
