import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Calendar,
  CheckCircle2,
  Eye,
  FileText,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { getInvoices, uploadInvoice } from '../api/invoices';
import {
  CurrencyChip,
  DocTypeBadge,
  OcrConfidenceBadge,
  StatusBadge,
} from '../components/Badge';
import {
  ConsentShieldCard,
  EmptyState,
  ErrorBanner,
  SkeletonCard,
} from '../components/FeedbackStates';
import { InvoiceOcrDrawer } from '../components/InvoiceOcrDrawer';
import { useRole } from '../context/RoleContext';
import {
  InvoiceDirection,
  InvoiceDocType,
  InvoiceRecord,
  SupportedCurrency,
} from '../types';
import {
  formatCurrency,
  formatINR,
  isBuddhistEraRawDate,
} from '../utils/format';

const DOC_TYPE_FILTERS: Array<{ label: string; value: InvoiceDocType | '' }> = [
  { label: 'All Types', value: '' },
  { label: 'PO Invoice', value: 'PO_INVOICE' },
  { label: 'Non-PO Invoice', value: 'NON_PO_INVOICE' },
  { label: 'Credit Note', value: 'CREDIT_NOTE' },
  { label: 'Debit Note', value: 'DEBIT_NOTE' },
];

const CURRENCY_FILTERS: Array<SupportedCurrency | ''> = [
  '',
  'GBP',
  'PHP',
  'THB',
  'USD',
  'EUR',
  'INR',
];

const ACCEPTED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg'];

interface UploadProgressState {
  current: number;
  total: number;
  filename: string;
}

interface UploadBatchSummary {
  succeededCount: number;
  totalCount: number;
  failedFiles: string[];
}

export const InvoicesPage: React.FC = () => {
  const {
    clientId,
    clientsLoading,
    actorRole,
    setViewMode,
    openSetupModal,
    workspaceVersion,
  } = useRole();
  const [searchParams, setSearchParams] = useSearchParams();
  const readOnly = actorRole === 'AUDITOR';

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  // Filters
  const [docTypeFilter, setDocTypeFilter] = useState<InvoiceDocType | ''>('');
  const [currencyFilter, setCurrencyFilter] = useState<SupportedCurrency | ''>('');
  const [directionFilter, setDirectionFilter] = useState<InvoiceDirection | ''>('');
  const [searchQuery, setSearchQuery] = useState('');

  // Multi-File Upload & OCR Progress State
  const [uploadDirection, setUploadDirection] = useState<InvoiceDirection>('PAYABLE');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [uploadSummary, setUploadSummary] = useState<UploadBatchSummary | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // Drawer Inspection State
  const [inspectedInvoice, setInspectedInvoice] = useState<InvoiceRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadInvoices = useCallback(async () => {
    if (!clientId) {
      setInvoices([]);
      setInspectedInvoice(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await getInvoices({
        clientId,
        docType: docTypeFilter,
        currency: currencyFilter,
        direction: directionFilter,
        search: searchQuery || undefined,
      });
      setInvoices(res.invoices);
      const inspectId = searchParams.get('inspect');
      if (inspectId) {
        const found = res.invoices.find((i) => i.id === inspectId);
        if (found) setInspectedInvoice(found);
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [
    clientId,
    docTypeFilter,
    currencyFilter,
    directionFilter,
    searchQuery,
    searchParams,
    workspaceVersion,
  ]);

  useEffect(() => {
    if (clientsLoading && !clientId) return;
    loadInvoices();
  }, [clientsLoading, clientId, loadInvoices]);

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    if (!clientId || readOnly) return;
    const files = Array.from(fileList).filter((f) => {
      const lower = f.name.toLowerCase();
      return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
    });

    if (files.length === 0) {
      setError(
        new Error('Please select one or more PDF, PNG, JPG, or JPEG invoice files.'),
      );
      return;
    }

    setUploading(true);
    setUploadSummary(null);
    setError(null);

    const createdList: InvoiceRecord[] = [];
    const failedFiles: string[] = [];
    let lastError: unknown = null;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploadProgress({
          current: i + 1,
          total: files.length,
          filename: file.name,
        });
        try {
          const created = await uploadInvoice({
            file,
            clientId,
            directionHint: uploadDirection,
          });
          createdList.push(created);
        } catch (err) {
          failedFiles.push(file.name);
          lastError = err;
        }
      }

      await loadInvoices();
      setUploadSummary({
        succeededCount: createdList.length,
        totalCount: files.length,
        failedFiles,
      });

      if (lastError) {
        setError(lastError);
      }
      if (files.length === 1 && createdList.length === 1) {
        setInspectedInvoice(createdList[0]);
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const summaryStats = useMemo(() => {
    const beCount = invoices.filter((i) =>
      isBuddhistEraRawDate(i.original_date_raw, i.issue_date),
    ).length;
    const creditCount = invoices.filter((i) => i.signed_amount < 0).length;
    const matchedCount = invoices.filter(
      (i) => i.status === 'PAID' || i.reconciled_txn_id !== null,
    ).length;
    return { beCount, creditCount, matchedCount };
  }, [invoices]);

  const hasActiveFilters = Boolean(
    docTypeFilter || currencyFilter || directionFilter || searchQuery.trim(),
  );

  if (error instanceof ApiError && error.status === 403) {
    return (
      <ConsentShieldCard
        code={error.code}
        message={error.message}
        title="Invoice & OCR Register Restricted"
        primaryCtaLabel="Switch to MSME Digital CFO"
        onPrimaryCta={() => setViewMode('msme')}
        secondaryCtaLabel="Open RM Portfolio 360"
        onSecondaryCta={() => setViewMode('rm')}
      />
    );
  }

  if (!clientsLoading && !clientId) {
    return (
      <EmptyState
        icon={FileText}
        title="No organization configured yet"
        description="Set up your business profile first to upload scanned PDF/PNG/JPG invoices, convert Buddhist Era dates, and reconcile UTR settlements."
        primaryAction={{
          label: '+ Setup Organization & Bank Account',
          onClick: () => openSetupModal('org'),
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Multi-File Invoice OCR Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length && !readOnly) {
            void handleUploadFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-2xl border-2 border-dashed p-5 transition ${
          dragOver
            ? 'border-[#5B4CE2] bg-indigo-50/40'
            : 'border-slate-300 bg-white hover:border-[#5B4CE2]'
        }`}
      >
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-[#5B4CE2]">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Multi-Country Invoice Intelligence & Scanned PDF OCR Studio
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Drag and drop one or multiple PDF, PNG, or JPG invoices — automatic Buddhist Era calendar conversion (BE − 543), credit memo negative signs, multi-page extraction, and line items.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 text-slate-600">
                  <span>Upload Direction Hint:</span>
                  <select
                    value={uploadDirection}
                    onChange={(e) => setUploadDirection(e.target.value as InvoiceDirection)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs"
                  >
                    <option value="PAYABLE">PAYABLE (Vendor Bill)</option>
                    <option value="RECEIVABLE">RECEIVABLE (Customer Inv)</option>
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleUploadFiles(e.target.files);
                }
                e.target.value = '';
              }}
            />
            {!readOnly && (
              <button
                type="button"
                disabled={uploading || !clientId}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-full bg-[#5B4CE2] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#4F46E5] disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                {uploading ? 'Processing OCR...' : 'Upload PDF / Image Invoices'}
              </button>
            )}
          </div>
        </div>

        {/* Live Multi-File Upload Progress Bar */}
        {uploading && uploadProgress && (
          <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-indigo-900">
              <span>
                Processing invoice {uploadProgress.current} of {uploadProgress.total}...{' '}
                <span className="font-mono font-normal text-indigo-700">
                  ({uploadProgress.filename})
                </span>
              </span>
              <span className="font-mono tabular-nums">
                {Math.round((uploadProgress.current / uploadProgress.total) * 100)}%
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-indigo-100">
              <div
                className="h-full rounded-full bg-[#5B4CE2] transition-all duration-300"
                style={{
                  width: `${(uploadProgress.current / uploadProgress.total) * 100}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Upload Batch Result Summary */}
        {uploadSummary && !uploading && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>
                OCR Upload Complete: <strong>{uploadSummary.succeededCount}</strong> of{' '}
                <strong>{uploadSummary.totalCount}</strong> invoice(s) extracted and indexed.
                {uploadSummary.failedFiles.length > 0 && (
                  <span className="ml-1 text-rose-700">
                    Failed: {uploadSummary.failedFiles.join(', ')}
                  </span>
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setUploadSummary(null)}
              className="text-emerald-700 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {error !== null && <ErrorBanner error={error} onRetry={loadInvoices} />}

      {/* Filter Chips & Search Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Doc Type Filter Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            {DOC_TYPE_FILTERS.map((dt) => (
              <button
                key={dt.label}
                type="button"
                onClick={() => setDocTypeFilter(dt.value)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                  docTypeFilter === dt.value
                    ? 'border-[#5B4CE2] bg-[#5B4CE2] text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {dt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={directionFilter}
              onChange={(e) => setDirectionFilter(e.target.value as InvoiceDirection | '')}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
            >
              <option value="">AR & AP (All)</option>
              <option value="RECEIVABLE">Receivables (AR)</option>
              <option value="PAYABLE">Payables (AP)</option>
            </select>

            <div className="relative">
              <Search className="absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search invoice #, vendor, PO..."
                className="w-56 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-[#5B4CE2] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={loadInvoices}
              className="rounded-xl border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
              aria-label="Refresh invoices"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Currency Filter Chips + Highlights */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Currency:
            </span>
            {CURRENCY_FILTERS.map((ccy) => (
              <button
                key={ccy || 'ALL'}
                type="button"
                onClick={() => setCurrencyFilter(ccy)}
                className={`rounded-lg border px-2.5 py-0.5 font-mono text-[11px] font-semibold transition ${
                  currencyFilter === ccy
                    ? 'border-[#5B4CE2] bg-indigo-50 text-[#4338CA]'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {ccy || 'ALL'}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums">
            <span>{invoices.length} invoices</span>
            <span>•</span>
            <span>{summaryStats.beCount} BE dates converted</span>
            <span>•</span>
            <span>{summaryStats.creditCount} credit memos</span>
            <span>•</span>
            <span>{summaryStats.matchedCount} matched</span>
          </div>
        </div>
      </div>

      {/* Invoice Register Table */}
      {loading ? (
        <SkeletonCard className="h-72" />
      ) : invoices.length === 0 ? (
        <EmptyState
          icon={FileText}
          title={hasActiveFilters ? 'No invoices match current filters' : 'No invoices uploaded yet'}
          description={
            hasActiveFilters
              ? 'Try clearing one or more active filters, or upload new PDF/image invoices.'
              : 'Drop one or multiple PDF, PNG, or JPG invoices above to extract line items, tax IDs, Buddhist Era dates, and multi-currency amounts.'
          }
          primaryAction={
            !readOnly
              ? {
                  label: 'Upload PDF / Image Invoices',
                  onClick: () => fileInputRef.current?.click(),
                }
              : undefined
          }
          secondaryAction={
            hasActiveFilters
              ? {
                  label: 'Clear Filters',
                  onClick: () => {
                    setDocTypeFilter('');
                    setCurrencyFilter('');
                    setDirectionFilter('');
                    setSearchQuery('');
                  },
                }
              : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
          <div className="custom-scrollbar overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Document & Pages</th>
                  <th className="px-4 py-3">Classification</th>
                  <th className="px-4 py-3">Vendor / Client & Invoice #</th>
                  <th className="px-4 py-3">Dates & Era Conversion</th>
                  <th className="px-4 py-3 text-right">Signed Amount</th>
                  <th className="px-4 py-3">OCR Confidence</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((inv) => {
                  const isBe = isBuddhistEraRawDate(inv.original_date_raw, inv.issue_date);
                  const isNegative = inv.signed_amount < 0;

                  return (
                    <tr
                      key={inv.id}
                      className="cursor-pointer transition hover:bg-slate-50/80"
                      onClick={() => {
                        setInspectedInvoice(inv);
                        setSearchParams({ inspect: inv.id });
                      }}
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">
                          {inv.source_filename || `${inv.invoice_number}.pdf`}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 tabular-nums">
                            {inv.page_count} {inv.page_count === 1 ? 'page' : 'pages'}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">
                            {inv.ocr_engine}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <DocTypeBadge docType={inv.doc_type} />
                          <span className="text-[10px] font-semibold uppercase text-slate-400">
                            {inv.direction}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{inv.counterparty_name}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-500">
                          <span>#{inv.invoice_number}</span>
                          {inv.po_number && (
                            <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] text-indigo-700">
                              PO: {inv.po_number}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 font-mono text-[11px] tabular-nums">
                        <div className="text-slate-800">{inv.issue_date}</div>
                        {isBe && inv.original_date_raw && (
                          <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            <Calendar className="h-3 w-3" />
                            BE {inv.original_date_raw} → {inv.issue_date}
                          </div>
                        )}
                        {!isBe && inv.due_date && (
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            Due: {inv.due_date}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="flex items-center justify-end gap-1.5">
                          <CurrencyChip currency={inv.currency} />
                          <span
                            className={`font-mono text-sm font-bold ${
                              isNegative ? 'text-teal-700' : 'text-slate-900'
                            }`}
                          >
                            {formatCurrency(inv.signed_amount, inv.currency)}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                          ≈ {formatINR(inv.signed_amount_inr)}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <OcrConfidenceBadge confidence={inv.ocr_confidence} />
                          {inv.human_reviewed && (
                            <span className="text-[10px] font-medium text-emerald-700">
                              ✓ Human Reviewed
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <StatusBadge
                            tone={
                              inv.status === 'PAID' || inv.status === 'APPLIED_CREDIT'
                                ? 'emerald'
                                : inv.status === 'OVERDUE'
                                  ? 'rose'
                                  : inv.status === 'PARTIALLY_PAID'
                                    ? 'amber'
                                    : 'sky'
                            }
                          >
                            {inv.status}
                          </StatusBadge>
                          {inv.reconciled_txn_id && (
                            <span className="font-mono text-[10px] text-emerald-700">
                              UTR Linked
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setInspectedInvoice(inv);
                            setSearchParams({ inspect: inv.id });
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-indigo-300 hover:text-[#4F46E5]"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {inspectedInvoice && (
        <InvoiceOcrDrawer
          invoice={inspectedInvoice}
          clientId={clientId}
          readOnly={readOnly}
          onClose={() => {
            setInspectedInvoice(null);
            setSearchParams({});
          }}
          onUpdated={(updated) => {
            setInspectedInvoice(updated);
            setInvoices((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
          }}
        />
      )}
    </div>
  );
};
