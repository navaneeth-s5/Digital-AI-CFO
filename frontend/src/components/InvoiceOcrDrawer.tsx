import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Link2,
  Plus,
  Save,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { buildGovernanceHeaders } from '../api/client';
import { getInvoicePageImageUrl, reconcileInvoice, updateInvoice } from '../api/invoices';
import { getTransactions } from '../api/statements';
import {
  InvoiceDirection,
  InvoiceDocType,
  InvoiceLineItem,
  InvoiceRecord,
  InvoiceStatus,
  SupportedCurrency,
  TransactionRecord,
} from '../types';
import {
  SUPPORTED_CURRENCIES,
  formatCurrency,
  formatINR,
  isBuddhistEraRawDate,
} from '../utils/format';
import { DocTypeBadge, OcrConfidenceBadge, StatusBadge } from './Badge';
import { ErrorBanner } from './FeedbackStates';

interface InvoiceOcrDrawerProps {
  invoice: InvoiceRecord;
  clientId: string;
  readOnly?: boolean;
  onClose: () => void;
  onUpdated: (updated: InvoiceRecord) => void;
}

const DOC_TYPES: InvoiceDocType[] = ['PO_INVOICE', 'NON_PO_INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE'];
const STATUS_OPTIONS: InvoiceStatus[] = [
  'OPEN',
  'PARTIALLY_PAID',
  'PAID',
  'OVERDUE',
  'APPLIED_CREDIT',
  'DISPUTED',
];

export const InvoiceOcrDrawer: React.FC<InvoiceOcrDrawerProps> = ({
  invoice,
  clientId,
  readOnly = false,
  onClose,
  onUpdated,
}) => {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [imgError, setImgError] = useState(false);
  const [pageBlobUrl, setPageBlobUrl] = useState<string | null>(null);
  const [loadingImage, setLoadingImage] = useState(false);
  const [focusedField, setFocusedField] = useState<string>('invoice_number');

  // Editable form state
  const [docType, setDocType] = useState<InvoiceDocType>(invoice.doc_type);
  const [direction, setDirection] = useState<InvoiceDirection>(invoice.direction);
  const [invoiceNumber, setInvoiceNumber] = useState(invoice.invoice_number);
  const [poNumber, setPoNumber] = useState(invoice.po_number || '');
  const [refInvNumber, setRefInvNumber] = useState(invoice.reference_invoice_number || '');
  const [counterparty, setCounterparty] = useState(invoice.counterparty_name);
  const [issueDate, setIssueDate] = useState(invoice.issue_date);
  const [dueDate, setDueDate] = useState(invoice.due_date || '');
  const [currency, setCurrency] = useState<SupportedCurrency>(invoice.currency);
  const [subtotal, setSubtotal] = useState(String(invoice.subtotal_amount));
  const [taxAmount, setTaxAmount] = useState(String(invoice.tax_amount));
  const [grossAmount, setGrossAmount] = useState(String(invoice.gross_amount));
  const [status, setStatus] = useState<InvoiceStatus>(invoice.status);
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>(invoice.line_items || []);

  // Reconcile candidate transactions
  const [candidates, setCandidates] = useState<TransactionRecord[]>([]);
  const [selectedTxnId, setSelectedTxnId] = useState<string>('');
  const [reconciling, setReconciling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    setPage(1);
    setImgError(false);
    setDocType(invoice.doc_type);
    setDirection(invoice.direction);
    setInvoiceNumber(invoice.invoice_number);
    setPoNumber(invoice.po_number || '');
    setRefInvNumber(invoice.reference_invoice_number || '');
    setCounterparty(invoice.counterparty_name);
    setIssueDate(invoice.issue_date);
    setDueDate(invoice.due_date || '');
    setCurrency(invoice.currency);
    setSubtotal(String(invoice.subtotal_amount));
    setTaxAmount(String(invoice.tax_amount));
    setGrossAmount(String(invoice.gross_amount));
    setStatus(invoice.status);
    setLineItems(invoice.line_items || []);
    setFeedback(null);
    setError(null);
  }, [invoice]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  useEffect(() => {
    getTransactions({ clientId, limit: 100 })
      .then((res) => {
        const sorted = [...res.transactions]
          .filter((t) => t.reconciliation_status !== 'MATCHED' || t.id === invoice.reconciled_txn_id)
          .sort((a, b) => {
            const score = (t: TransactionRecord) => {
              let s = 0;
              if (t.currency === invoice.currency) s += 3;
              if (
                Math.abs(t.amount - Math.abs(invoice.gross_amount)) <
                Math.max(5, invoice.gross_amount * 0.03)
              )
                s += 5;
              if (
                t.description.toLowerCase().includes(invoice.invoice_number.toLowerCase()) ||
                (t.counterparty || '')
                  .toLowerCase()
                  .includes(invoice.counterparty_name.slice(0, 6).toLowerCase())
              )
                s += 4;
              return s;
            };
            return score(b) - score(a);
          });
        setCandidates(sorted);
        if (sorted[0]) setSelectedTxnId(sorted[0].id);
      })
      .catch(() => {
        // Non-blocking
      });
  }, [clientId, invoice]);

  const pageImageUrl = useMemo(
    () => getInvoicePageImageUrl(invoice.id, page, clientId),
    [invoice.id, page, clientId],
  );

  useEffect(() => {
    if (!invoice.source_filename) {
      setImgError(true);
      setPageBlobUrl(null);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    setLoadingImage(true);
    setImgError(false);

    fetch(pageImageUrl, { headers: buildGovernanceHeaders() })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setPageBlobUrl(createdUrl);
          setImgError(false);
        } else {
          URL.revokeObjectURL(createdUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPageBlobUrl(null);
          setImgError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingImage(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [pageImageUrl, invoice.source_filename]);

  const handleSaveReview = async () => {
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const updated = await updateInvoice(invoice.id, {
        doc_type: docType,
        direction,
        invoice_number: invoiceNumber.trim(),
        po_number: poNumber.trim() || null,
        reference_invoice_number: refInvNumber.trim() || null,
        counterparty_name: counterparty.trim(),
        issue_date: issueDate,
        due_date: dueDate || null,
        currency,
        subtotal_amount: parseFloat(subtotal) || 0,
        tax_amount: parseFloat(taxAmount) || 0,
        gross_amount: Math.max(0, parseFloat(grossAmount) || 0),
        status,
        line_items: lineItems,
        human_reviewed: true,
      });
      setFeedback('Human review saved and logged to immutable audit trail.');
      onUpdated(updated);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleReconcile = async () => {
    if (!selectedTxnId) return;
    setReconciling(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await reconcileInvoice(invoice.id, {
        client_id: clientId,
        transaction_id: selectedTxnId,
        matched_amount: Math.abs(invoice.gross_amount),
      });
      setFeedback(`Reconciled to transaction ${res.transaction.reference_no || res.transaction.id} (Audit: ${res.audit_log_id}).`);
      onUpdated(res.invoice);
    } catch (err) {
      setError(err);
    } finally {
      setReconciling(false);
    }
  };

  const isBeDate = isBuddhistEraRawDate(invoice.original_date_raw, invoice.issue_date);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-6xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Invoice OCR & Line-Item Inspection Drawer"
      >
        {/* Drawer Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-[#081B4B] px-5 py-3.5 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10">
              <FileText className="h-4 w-4 text-indigo-200" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">
                  {invoice.source_filename || invoice.invoice_number}
                </span>
                <DocTypeBadge docType={invoice.doc_type} />
                <OcrConfidenceBadge confidence={invoice.ocr_confidence} />
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-300">
                <span>Engine: {invoice.ocr_engine}</span>
                <span>•</span>
                <span>
                  Pages OCR: {invoice.pages_ocr_processed}/{invoice.page_count}
                </span>
                {isBeDate && invoice.original_date_raw && (
                  <>
                    <span>•</span>
                    <span className="text-amber-300">
                      BE Converted: {invoice.original_date_raw} → {invoice.issue_date}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Close drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Split-View Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
          {/* Left Pane (45% -> 5 cols): Rendered PDF Page Image + Stepper */}
          <div className="flex flex-col border-b border-slate-200 bg-slate-100/80 lg:col-span-5 lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2.5 text-xs">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-2 font-mono text-[11px] font-medium text-slate-700 tabular-nums">
                  Page {page} of {Math.max(1, invoice.page_count)}
                </span>
                <button
                  type="button"
                  disabled={page >= invoice.page_count}
                  onClick={() => setPage((p) => Math.min(invoice.page_count, p + 1))}
                  className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(60, z - 15))}
                  className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="w-10 text-center font-mono text-[11px] text-slate-600 tabular-nums">
                  {zoom}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(180, z + 15))}
                  className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-50"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 overflow-auto p-4">
              {/* Synchronized Field Focus Pill */}
              <div className="mb-3 flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/90 px-3 py-1.5 text-[11px] text-indigo-800">
                <span>
                  OCR Focus Target:{' '}
                  <strong className="font-mono uppercase">{focusedField}</strong>
                </span>
                <span className="font-mono">
                  {Math.round(invoice.ocr_confidence * 100)}% conf
                </span>
              </div>

              {loadingImage ? (
                <div className="flex h-80 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs text-slate-500">
                  Rendering PDF page {page}...
                </div>
              ) : !imgError && pageBlobUrl ? (
                <div className="relative mx-auto w-fit overflow-hidden rounded-xl border border-slate-300 bg-white shadow-md">
                  <img
                    src={pageBlobUrl}
                    alt={`${invoice.source_filename || invoice.invoice_number} page ${page}`}
                    style={{ width: `${zoom}%`, maxWidth: 'none' }}
                    className="block min-w-[320px] object-contain"
                    onError={() => setImgError(true)}
                  />
                  {/* Subtle OCR Focus Highlight Overlay */}
                  <div className="pointer-events-none absolute inset-x-6 top-8 h-12 rounded-lg border-2 border-[#5B4CE2]/50 bg-[#5B4CE2]/10" />
                </div>
              ) : (
                <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="font-semibold text-slate-800">
                      Extracted OCR Text & Structured Snapshot
                    </span>
                    <StatusBadge tone="indigo">{invoice.ocr_engine}</StatusBadge>
                  </div>
                  {invoice.raw_ocr_text ? (
                    <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 border border-slate-200">
                      {invoice.raw_ocr_text}
                    </pre>
                  ) : (
                    <p className="text-slate-500">
                      No rasterized PDF image preview available for this invoice. Use the structured extracted fields on the right to review or reconcile.
                    </p>
                  )}
                  {Object.keys(invoice.extracted_fields || {}).length > 0 && (
                    <div>
                      <div className="mb-1 font-semibold text-slate-700">
                        Extracted Signals
                      </div>
                      <pre className="max-h-40 overflow-auto rounded-xl bg-indigo-50/40 p-2.5 font-mono text-[11px] text-slate-700 border border-indigo-100">
                        {JSON.stringify(invoice.extracted_fields, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Pane (55% -> 7 cols): Editable Header Metadata, Line Items & 1-Click Reconcile */}
          <div className="flex flex-col overflow-y-auto p-5 lg:col-span-7 space-y-5">
            {error !== null && <ErrorBanner error={error} />}

            {feedback && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                {feedback}
              </div>
            )}

            {invoice.warnings.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  OCR & Multi-Page Packet Notes
                </div>
                <ul className="mt-1 list-disc pl-5 space-y-0.5 text-[11px]">
                  {invoice.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Header Metadata Form */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  Extracted Document Header
                </h3>
                {invoice.signed_amount < 0 && (
                  <StatusBadge tone="teal">
                    Credit Offset: {formatCurrency(invoice.signed_amount, invoice.currency)}
                  </StatusBadge>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Doc Type</span>
                  <select
                    disabled={readOnly}
                    value={docType}
                    onFocus={() => setFocusedField('doc_type')}
                    onChange={(e) => setDocType(e.target.value as InvoiceDocType)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {DOC_TYPES.map((dt) => (
                      <option key={dt} value={dt}>
                        {dt}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Direction</span>
                  <select
                    disabled={readOnly}
                    value={direction}
                    onFocus={() => setFocusedField('direction')}
                    onChange={(e) => setDirection(e.target.value as InvoiceDirection)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="RECEIVABLE">RECEIVABLE (AR)</option>
                    <option value="PAYABLE">PAYABLE (AP)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Status</span>
                  <select
                    disabled={readOnly}
                    value={status}
                    onFocus={() => setFocusedField('status')}
                    onChange={(e) => setStatus(e.target.value as InvoiceStatus)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Invoice Number</span>
                  <input
                    disabled={readOnly}
                    type="text"
                    value={invoiceNumber}
                    onFocus={() => setFocusedField('invoice_number')}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">PO Reference</span>
                  <input
                    disabled={readOnly}
                    type="text"
                    value={poNumber}
                    onFocus={() => setFocusedField('po_number')}
                    onChange={(e) => setPoNumber(e.target.value)}
                    placeholder="Optional PO #"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Orig Invoice Ref</span>
                  <input
                    disabled={readOnly}
                    type="text"
                    value={refInvNumber}
                    onFocus={() => setFocusedField('reference_invoice_number')}
                    onChange={(e) => setRefInvNumber(e.target.value)}
                    placeholder="For CR/DR notes"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="font-medium text-slate-600">Vendor / Counterparty</span>
                  <input
                    disabled={readOnly}
                    type="text"
                    value={counterparty}
                    onFocus={() => setFocusedField('counterparty_name')}
                    onChange={(e) => setCounterparty(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Currency</span>
                  <select
                    disabled={readOnly}
                    value={currency}
                    onFocus={() => setFocusedField('currency')}
                    onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">
                    Issue Date {isBeDate && <span className="text-amber-700">(BE Converted)</span>}
                  </span>
                  <input
                    disabled={readOnly}
                    type="date"
                    value={issueDate}
                    onFocus={() => setFocusedField('issue_date')}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Due Date</span>
                  <input
                    disabled={readOnly}
                    type="date"
                    value={dueDate}
                    onFocus={() => setFocusedField('due_date')}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Gross Amount ({currency})</span>
                  <input
                    disabled={readOnly}
                    type="number"
                    step="0.01"
                    min="0"
                    value={grossAmount}
                    onFocus={() => setFocusedField('gross_amount')}
                    onChange={(e) => setGrossAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Subtotal ({currency})</span>
                  <input
                    disabled={readOnly}
                    type="number"
                    step="0.01"
                    value={subtotal}
                    onFocus={() => setFocusedField('subtotal_amount')}
                    onChange={(e) => setSubtotal(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-600">Tax / VAT ({currency})</span>
                  <input
                    disabled={readOnly}
                    type="number"
                    step="0.01"
                    value={taxAmount}
                    onFocus={() => setFocusedField('tax_amount')}
                    onChange={(e) => setTaxAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums"
                  />
                </label>

                <div className="flex flex-col justify-end rounded-lg bg-white px-3 py-1.5 border border-slate-200">
                  <span className="text-[10px] text-slate-400">INR Equivalent</span>
                  <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                    {formatINR(invoice.signed_amount_inr)}
                  </span>
                </div>
              </div>
            </div>

            {/* Extracted Line Items Table */}
            <div className="rounded-2xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
                <h3 className="text-sm font-semibold text-slate-900">
                  Extracted Line Items ({lineItems.length})
                </h3>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() =>
                      setLineItems((prev) => [
                        ...prev,
                        { description: 'New line item', quantity: 1, unit_price: 0, amount: 0 },
                      ])
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#5B4CE2] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Line Item
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="w-20 px-3 py-2 text-right">Qty</th>
                      <th className="w-24 px-3 py-2 text-right">Unit Price</th>
                      <th className="w-24 px-3 py-2 text-right">Amount</th>
                      {!readOnly && <th className="w-10 px-2 py-2" />}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lineItems.map((item, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-2 font-mono text-slate-400 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            disabled={readOnly}
                            type="text"
                            value={item.description}
                            onChange={(e) =>
                              setLineItems((prev) =>
                                prev.map((it, i) =>
                                  i === idx ? { ...it, description: e.target.value } : it,
                                ),
                              )
                            }
                            className="w-full rounded border border-transparent px-1.5 py-0.5 hover:border-slate-200 focus:border-[#5B4CE2] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            disabled={readOnly}
                            type="number"
                            step="0.01"
                            value={item.quantity}
                            onChange={(e) => {
                              const qty = parseFloat(e.target.value) || 0;
                              setLineItems((prev) =>
                                prev.map((it, i) =>
                                  i === idx
                                    ? {
                                        ...it,
                                        quantity: qty,
                                        amount: Number((qty * it.unit_price).toFixed(2)),
                                      }
                                    : it,
                                ),
                              );
                            }}
                            className="w-full rounded border border-transparent px-1.5 py-0.5 text-right font-mono tabular-nums hover:border-slate-200 focus:border-[#5B4CE2] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            disabled={readOnly}
                            type="number"
                            step="0.01"
                            value={item.unit_price}
                            onChange={(e) => {
                              const price = parseFloat(e.target.value) || 0;
                              setLineItems((prev) =>
                                prev.map((it, i) =>
                                  i === idx
                                    ? {
                                        ...it,
                                        unit_price: price,
                                        amount: Number((it.quantity * price).toFixed(2)),
                                      }
                                    : it,
                                ),
                              );
                            }}
                            className="w-full rounded border border-transparent px-1.5 py-0.5 text-right font-mono tabular-nums hover:border-slate-200 focus:border-[#5B4CE2] focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            disabled={readOnly}
                            type="number"
                            step="0.01"
                            value={item.amount}
                            onChange={(e) => {
                              const amt = parseFloat(e.target.value) || 0;
                              setLineItems((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, amount: amt } : it)),
                              );
                            }}
                            className="w-full rounded border border-transparent px-1.5 py-0.5 text-right font-mono font-semibold tabular-nums hover:border-slate-200 focus:border-[#5B4CE2] focus:outline-none"
                          />
                        </td>
                        {!readOnly && (
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setLineItems((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="text-slate-400 hover:text-rose-600"
                              aria-label="Remove line item"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                    {lineItems.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-4 text-center text-slate-400">
                          No line items extracted. Click "+ Add Line Item" to record breakdown.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 1-Click Reconcile to Bank Transaction */}
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <Link2 className="h-4 w-4 text-[#5B4CE2]" />
                  1-Click Reconcile to Bank Transaction
                </div>
                {invoice.reconciled_txn_id && (
                  <StatusBadge tone="emerald">
                    Linked Txn: {invoice.reconciled_txn_id}
                  </StatusBadge>
                )}
              </div>

              {!readOnly && (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <select
                    value={selectedTxnId}
                    onChange={(e) => setSelectedTxnId(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
                  >
                    {candidates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.txn_date} • {t.description.slice(0, 38)} •{' '}
                        {formatCurrency(t.amount, t.currency)} ({t.reconciliation_status})
                      </option>
                    ))}
                    {candidates.length === 0 && (
                      <option value="">No candidate bank transactions loaded</option>
                    )}
                  </select>
                  <button
                    type="button"
                    disabled={reconciling || !selectedTxnId}
                    onClick={handleReconcile}
                    className="shrink-0 rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {reconciling ? 'Matching...' : 'Reconcile to Bank Txn'}
                  </button>
                </div>
              )}
            </div>

            {/* Footer Save Human Review CTA */}
            {!readOnly && (
              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveReview}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-5 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving Review...' : 'Approve & Save Human Review'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
