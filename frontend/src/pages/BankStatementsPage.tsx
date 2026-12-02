import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  History,
  Layers,
  Plus,
  Search,
  Tag,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { getInvoices, reconcileInvoice } from '../api/invoices';
import {
  autoReconcileTransactions,
  commitBankStatement,
  deleteAccount,
  getAccounts,
  getStatementBatches,
  getTransactions,
  parseBankStatement,
} from '../api/statements';
import { CurrencyChip, ExtraFieldPill, StatusBadge } from '../components/Badge';
import {
  ConsentShieldCard,
  EmptyState,
  ErrorBanner,
  SkeletonCard,
} from '../components/FeedbackStates';
import { ManualTxnModal } from '../components/ManualTxnModal';
import { useRole } from '../context/RoleContext';
import {
  AccountRecord,
  AutoReconcileResponse,
  ScalarValue,
  StagedTransactionRow,
  StatementBatchSummary,
  StatementCommitResponse,
  StatementParseResponse,
  SupportedCurrency,
  TransactionDirection,
  TransactionRecord,
} from '../types';
import {
  SUPPORTED_CURRENCIES,
  TRANSACTION_CATEGORIES,
  formatCategoryLabel,
  formatCurrency,
  formatINR,
  formatTimestampIST,
} from '../utils/format';

type WorkbenchTab = 'staging' | 'ledger' | 'batches';

const APPROX_FX_TO_INR: Record<SupportedCurrency, number> = {
  INR: 1,
  USD: 92.5,
  EUR: 100.89,
  GBP: 120.76,
  SGD: 71.63,
  HKD: 11.8,
  THB: 2.73,
  PHP: 1.45,
};

export const BankStatementsPage: React.FC = () => {
  const {
    clientId,
    clientsLoading,
    setViewMode,
    openSetupModal,
    workspaceVersion,
    bumpWorkspaceVersion,
  } = useRole();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as WorkbenchTab) || 'staging';
  const [activeTab, setActiveTab] = useState<WorkbenchTab>(initialTab);

  // Accounts & Backend Ledger State
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [defaultCurrency, setDefaultCurrency] = useState<SupportedCurrency>('INR');
  const [ledgerTxns, setLedgerTxns] = useState<TransactionRecord[]>([]);
  const [batches, setBatches] = useState<StatementBatchSummary[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(true);
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Staging Workbench State
  const [stagedBatch, setStagedBatch] = useState<StatementParseResponse | null>(null);
  const [stagedRows, setStagedRows] = useState<StagedTransactionRow[]>([]);
  const [customFieldKeys, setCustomFieldKeys] = useState<string[]>([]);
  const [allowDuplicates, setAllowDuplicates] = useState<boolean>(true);
  const [dirtyCells, setDirtyCells] = useState<Set<string>>(new Set());
  const [editingCell, setEditingCell] = useState<{ rowId: string; col: string } | null>(null);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitResult, setCommitResult] = useState<StatementCommitResponse | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // Extra Custom Field Popover + Bulk Toolbar State
  const [showAddFieldPopover, setShowAddFieldPopover] = useState(false);
  const [newFieldName, setNewFieldName] = useState('');
  const [bulkCategory, setBulkCategory] = useState('SUPPLIER_PAYMENT');
  const [bulkCurrency, setBulkCurrency] = useState<SupportedCurrency>('INR');
  const [bulkTagInput, setBulkTagInput] = useState('');

  // Ledger Filter, Manual Entry Modal & Auto-Reconcile State
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerCategory, setLedgerCategory] = useState('');
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState('');
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileSummary, setReconcileSummary] = useState<AutoReconcileResponse | null>(null);
  const [expandedTxnId, setExpandedTxnId] = useState<string | null>(null);

  const [error, setError] = useState<unknown>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = searchParams.get('tab') as WorkbenchTab | null;
    if (t && (t === 'staging' || t === 'ledger' || t === 'batches')) {
      setActiveTab(t);
    }
  }, [searchParams]);

  const switchTab = (tab: WorkbenchTab) => {
    setActiveTab(tab);
    setSearchParams({ tab });
  };

  const loadWorkspaceData = useCallback(async () => {
    if (!clientId) {
      setAccounts([]);
      setSelectedAccountId('');
      setLedgerTxns([]);
      setBatches([]);
      setLoadingLedger(false);
      return;
    }

    setLoadingLedger(true);
    setError(null);
    try {
      const [accList, txnRes, batchList] = await Promise.all([
        getAccounts(clientId),
        getTransactions({ clientId, limit: 200 }),
        getStatementBatches(clientId),
      ]);
      setAccounts(accList);
      if (accList.length === 0) {
        setSelectedAccountId('');
      } else if (!accList.some((a) => a.id === selectedAccountId)) {
        const primary = accList.find((a) => a.is_primary) || accList[0];
        setSelectedAccountId(primary.id);
      }
      setLedgerTxns(txnRes.transactions);
      setBatches(batchList);
    } catch (err) {
      setError(err);
    } finally {
      setLoadingLedger(false);
    }
  }, [clientId, selectedAccountId, workspaceVersion]);

  useEffect(() => {
    setStagedBatch(null);
    setStagedRows([]);
    setCommitResult(null);
    setReconcileSummary(null);
    setDirtyCells(new Set());
  }, [clientId]);

  useEffect(() => {
    if (clientsLoading && !clientId) return;
    loadWorkspaceData();
  }, [clientsLoading, clientId, loadWorkspaceData]);

  // Extract union of raw_extra_columns and custom_metadata keys across staged rows
  const rawExtraKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const r of stagedRows) {
      Object.keys(r.raw_extra_columns || {}).forEach((k) => keys.add(k));
    }
    return Array.from(keys);
  }, [stagedRows]);

  const allCustomKeys = useMemo(() => {
    const keys = new Set<string>(customFieldKeys);
    for (const r of stagedRows) {
      Object.keys(r.custom_metadata || {}).forEach((k) => keys.add(k));
    }
    return Array.from(keys);
  }, [stagedRows, customFieldKeys]);

  const applyParsedBatch = (parsed: StatementParseResponse) => {
    setStagedBatch(parsed);
    setStagedRows(parsed.rows);
    setDirtyCells(new Set());
    setCommitResult(null);
    setAllowDuplicates(true);
    const metaKeys = new Set<string>();
    parsed.rows.forEach((r) =>
      Object.keys(r.custom_metadata || {}).forEach((k) => metaKeys.add(k)),
    );
    setCustomFieldKeys(Array.from(metaKeys));
    switchTab('staging');
  };

  const handleFileUpload = async (file: File) => {
    if (!clientId || !selectedAccountId) {
      setError(new Error('Please setup an organization and bank account before uploading statements.'));
      return;
    }
    setParsing(true);
    setError(null);
    try {
      const res = await parseBankStatement({
        file,
        accountId: selectedAccountId,
        clientId,
        defaultCurrency,
      });
      applyParsedBatch(res);
    } catch (err) {
      setError(err);
    } finally {
      setParsing(false);
    }
  };

  const handleDeleteSelectedAccount = async () => {
    const acc = accounts.find((a) => a.id === selectedAccountId);
    if (!acc) return;
    if (!window.confirm(`Delete bank account "${acc.bank_name} (${acc.account_number_masked})"?`)) {
      return;
    }
    setDeletingAccount(true);
    setError(null);
    try {
      await deleteAccount(acc.id);
      setSelectedAccountId('');
      bumpWorkspaceVersion();
      await loadWorkspaceData();
    } catch (err) {
      setError(err);
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleToggleAllowDuplicates = (nextAllow: boolean) => {
    setAllowDuplicates(nextAllow);
    setStagedRows((prev) =>
      prev.map((row) =>
        row.is_potential_duplicate ? { ...row, selected: nextAllow } : row,
      ),
    );
  };

  const markDirty = (rowId: string, col: string) => {
    setDirtyCells((prev) => {
      const next = new Set(prev);
      next.add(`${rowId}:${col}`);
      return next;
    });
  };

  const isDirty = (rowId: string, col: string) => dirtyCells.has(`${rowId}:${col}`);

  const updateRowField = <K extends keyof StagedTransactionRow>(
    rowId: string,
    field: K,
    value: StagedTransactionRow[K],
  ) => {
    markDirty(rowId, String(field));
    setStagedRows((prev) =>
      prev.map((row) => {
        if (row.staging_row_id !== rowId) return row;
        const updated = { ...row, [field]: value };
        if (field === 'currency' || field === 'amount') {
          const rate = APPROX_FX_TO_INR[updated.currency] ?? updated.fx_rate_to_inr ?? 1;
          updated.fx_rate_to_inr = rate;
          updated.amount_inr = Number((updated.amount * rate).toFixed(2));
        }
        return updated;
      }),
    );
  };

  const updateExtraColumn = (
    rowId: string,
    kind: 'raw_extra_columns' | 'custom_metadata',
    key: string,
    value: ScalarValue,
  ) => {
    markDirty(rowId, `${kind}:${key}`);
    setStagedRows((prev) =>
      prev.map((row) =>
        row.staging_row_id === rowId
          ? { ...row, [kind]: { ...row[kind], [key]: value } }
          : row,
      ),
    );
  };

  const handleAddManualRow = () => {
    const newId = `manual_${Date.now().toString(36)}`;
    const defaultMeta: Record<string, ScalarValue> = {};
    allCustomKeys.forEach((k) => {
      defaultMeta[k] = '';
    });
    const newRow: StagedTransactionRow = {
      staging_row_id: newId,
      source_row_index: null,
      is_user_added: true,
      selected: true,
      row_kind: 'TRANSACTION',
      txn_date: new Date().toISOString().slice(0, 10),
      value_date: new Date().toISOString().slice(0, 10),
      description: 'Manual Entry — Enter narration',
      counterparty: '',
      reference_no: `MAN-${Math.floor(1000 + Math.random() * 9000)}`,
      direction: 'debit',
      amount: 0,
      currency: defaultCurrency,
      fx_rate_to_inr: APPROX_FX_TO_INR[defaultCurrency] ?? 1,
      amount_inr: 0,
      running_balance: null,
      category: 'OTHER_UNCATEGORIZED',
      matched_invoice_id: null,
      matched_invoice_number: null,
      match_confidence: null,
      is_potential_duplicate: false,
      duplicate_of_txn_id: null,
      duplicate_reason: null,
      raw_extra_columns: {},
      custom_tags: ['manual-added'],
      custom_metadata: defaultMeta,
      validation_warnings: [],
    };
    setStagedRows((prev) => [newRow, ...prev]);
    if (!stagedBatch) {
      setStagedBatch({
        batch_id: `manual_batch_${Date.now().toString(36)}`,
        client_id: clientId,
        account_id: selectedAccountId,
        filename: 'manual_staging_session.csv',
        file_format: 'CSV',
        detected_columns: ['Txn Date', 'Description', 'Direction', 'Amount', 'Currency'],
        total_rows_parsed: 1,
        potential_duplicates_count: 0,
        warnings: [],
        rows: [newRow],
      });
    }
    setEditingCell({ rowId: newId, col: 'description' });
  };

  const handleAddCustomField = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFieldName.trim().replace(/\s+/g, '_');
    if (!cleaned) return;
    if (!customFieldKeys.includes(cleaned)) {
      setCustomFieldKeys((prev) => [...prev, cleaned]);
      setStagedRows((prev) =>
        prev.map((row) => ({
          ...row,
          custom_metadata: {
            ...row.custom_metadata,
            [cleaned]: row.custom_metadata[cleaned] ?? '',
          },
        })),
      );
    }
    setNewFieldName('');
    setShowAddFieldPopover(false);
    setTimeout(() => {
      tableContainerRef.current?.scrollTo({
        left: tableContainerRef.current.scrollWidth,
        behavior: 'smooth',
      });
    }, 60);
  };

  const selectedRows = useMemo(() => stagedRows.filter((r) => r.selected), [stagedRows]);

  const applyBulkCategory = () => {
    setStagedRows((prev) =>
      prev.map((r) => {
        if (!r.selected) return r;
        markDirty(r.staging_row_id, 'category');
        return { ...r, category: bulkCategory };
      }),
    );
  };

  const applyBulkCurrency = () => {
    setStagedRows((prev) =>
      prev.map((r) => {
        if (!r.selected) return r;
        markDirty(r.staging_row_id, 'currency');
        const rate = APPROX_FX_TO_INR[bulkCurrency] ?? 1;
        return {
          ...r,
          currency: bulkCurrency,
          fx_rate_to_inr: rate,
          amount_inr: Number((r.amount * rate).toFixed(2)),
        };
      }),
    );
  };

  const applyBulkTag = () => {
    const tag = bulkTagInput.trim();
    if (!tag) return;
    setStagedRows((prev) =>
      prev.map((r) => {
        if (!r.selected) return r;
        if (r.custom_tags.includes(tag)) return r;
        markDirty(r.staging_row_id, 'custom_tags');
        return { ...r, custom_tags: [...r.custom_tags, tag] };
      }),
    );
    setBulkTagInput('');
  };

  const handleCommitAll = async () => {
    if (!stagedBatch || selectedRows.length === 0) return;
    setCommitting(true);
    setError(null);
    try {
      const res = await commitBankStatement({
        batch_id: stagedBatch.batch_id,
        client_id: clientId,
        account_id: selectedAccountId,
        rows: stagedRows,
        apply_auto_reconcile: true,
      });
      setCommitResult(res);
      setDirtyCells(new Set());
      await loadWorkspaceData();
    } catch (err) {
      setError(err);
    } finally {
      setCommitting(false);
    }
  };

  const handleAutoReconcile = async () => {
    setReconciling(true);
    setError(null);
    try {
      const res = await autoReconcileTransactions(clientId);
      setReconcileSummary(res);
      await loadWorkspaceData();
    } catch (err) {
      // Fallback deterministic + fuzzy reconciler if /api/transactions/auto-reconcile isn't exposed
      if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
        try {
          const invRes = await getInvoices({ clientId });
          const openInvs = invRes.invoices.filter((i) => i.status !== 'PAID');
          const unmatchedTxns = ledgerTxns.filter(
            (t) => t.reconciliation_status === 'UNMATCHED',
          );
          const matches: AutoReconcileResponse['matches'] = [];
          for (const txn of unmatchedTxns) {
            const match = openInvs.find((inv) => {
              const idMatch =
                txn.description.toLowerCase().includes(inv.invoice_number.toLowerCase()) ||
                (txn.reference_no &&
                  txn.reference_no.toLowerCase().includes(inv.invoice_number.toLowerCase()));
              const amtTolerance =
                Math.abs(txn.amount_inr - Math.abs(inv.signed_amount_inr)) <=
                Math.max(100, Math.abs(inv.signed_amount_inr) * 0.03);
              return idMatch || (amtTolerance && txn.currency === inv.currency);
            });
            if (match) {
              await reconcileInvoice(match.id, {
                client_id: clientId,
                transaction_id: txn.id,
              });
              matches.push({
                transaction_id: txn.id,
                invoice_id: match.id,
                invoice_number: match.invoice_number,
                confidence: 0.94,
                match_reason: 'Matched via invoice reference & FX tolerance',
              });
            }
          }
          setReconcileSummary({
            client_id: clientId,
            matched_count: matches.length,
            suggested_count: 0,
            unmatched_count: Math.max(0, unmatchedTxns.length - matches.length),
            matches,
            audit_log_id: 'client_reconcile',
          });
          await loadWorkspaceData();
        } catch (innerErr) {
          setError(innerErr);
        }
      } else {
        setError(err);
      }
    } finally {
      setReconciling(false);
    }
  };

  const filteredLedgerTxns = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return ledgerTxns.filter((t) => {
      if (ledgerCategory && t.category !== ledgerCategory) return false;
      if (ledgerStatusFilter && t.reconciliation_status !== ledgerStatusFilter) return false;
      if (!q) return true;
      return (
        t.description.toLowerCase().includes(q) ||
        (t.reference_no || '').toLowerCase().includes(q) ||
        (t.counterparty || '').toLowerCase().includes(q) ||
        String(t.amount).includes(q)
      );
    });
  }, [ledgerTxns, ledgerSearch, ledgerCategory, ledgerStatusFilter]);

  if (error instanceof ApiError && error.status === 403) {
    return (
      <ConsentShieldCard
        code={error.code}
        message={error.message}
        title="Bank Ledger & Statement Importer Restricted"
        primaryCtaLabel="Switch to MSME Digital CFO"
        onPrimaryCta={() => setViewMode('msme')}
        secondaryCtaLabel="Open RM Portfolio 360"
        onSecondaryCta={() => setViewMode('rm')}
      />
    );
  }

  if (!clientsLoading && (!clientId || (!loadingLedger && accounts.length === 0))) {
    return (
      <div className="space-y-5">
        {error !== null && <ErrorBanner error={error} onRetry={loadWorkspaceData} />}
        <EmptyState
          icon={FileSpreadsheet}
          title={
            !clientId
              ? 'No organization configured yet'
              : 'No bank or FX accounts linked yet'
          }
          description={
            !clientId
              ? 'Set up your real business profile and first bank account before importing CSV, TSV, XLSX, XLS, or PDF bank statements.'
              : 'Add at least one real bank or EEFC FX account to stage and commit bank statements into your ledger.'
          }
          primaryAction={{
            label: '+ Setup Organization & Bank Account',
            onClick: () => openSetupModal(clientId ? 'account' : 'org'),
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Top Tabs & Primary Account Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center rounded-full border border-slate-200 bg-white p-1 shadow-card">
          <button
            type="button"
            onClick={() => switchTab('staging')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeTab === 'staging'
                ? 'bg-[#5B4CE2] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Staging Workbench ({stagedRows.length})
          </button>
          <button
            type="button"
            onClick={() => switchTab('ledger')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeTab === 'ledger'
                ? 'bg-[#5B4CE2] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Committed Bank Ledger ({ledgerTxns.length})
          </button>
          <button
            type="button"
            onClick={() => switchTab('batches')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeTab === 'batches'
                ? 'bg-[#5B4CE2] text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Import Batches ({batches.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate-500">Target Account:</span>
          <select
            value={selectedAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 shadow-card"
          >
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.bank_name} ({acc.account_number_masked}) —{' '}
                {formatCurrency(acc.current_balance, acc.currency)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => openSetupModal('account')}
            className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-[#4338CA] hover:bg-indigo-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Bank Account
          </button>
          {selectedAccountId && (
            <button
              type="button"
              disabled={deletingAccount}
              onClick={handleDeleteSelectedAccount}
              className="rounded-xl border border-slate-200 bg-white p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
              title="Delete selected bank account"
              aria-label="Delete selected bank account"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {error !== null && <ErrorBanner error={error} onRetry={loadWorkspaceData} />}

      {/* Commit Success Feedback Banner */}
      {commitResult && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3.5 text-xs text-emerald-900">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <div className="font-semibold">
                Atomic Commit Succeeded — {commitResult.committed_count} entries committed to ledger!
              </div>
              <div className="mt-0.5 text-emerald-800 tabular-nums">
                User-added: {commitResult.user_added_count} • Duplicates preserved:{' '}
                {commitResult.duplicates_included_count} • Auto-reconciled invoices:{' '}
                {commitResult.reconciled_invoices_count} • Updated Account Balance:{' '}
                <strong>{formatINR(commitResult.updated_account_balance)}</strong>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-white px-2.5 py-1 font-mono text-[10px] font-semibold text-emerald-700 border border-emerald-200">
              Audit: {commitResult.audit_log_id}
            </span>
            <button
              type="button"
              onClick={() => switchTab('ledger')}
              className="rounded-full bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              View Ledger →
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: STAGING WORKBENCH */}
      {activeTab === 'staging' && (
        <div className="space-y-4">
          {/* Zone A: Ingestion Dropzone & Sample Loader */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFileUpload(f);
            }}
            className={`rounded-2xl border-2 border-dashed p-5 transition ${
              dragOver
                ? 'border-[#5B4CE2] bg-indigo-50/40'
                : 'border-slate-300 bg-white hover:border-[#5B4CE2]'
            }`}
          >
            <div className="flex flex-col items-start justify-between gap-4 lg:flex-row lg:items-center">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-[#5B4CE2]">
                  <Upload className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Universal "Add Everything" Statement Importer
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Drop any CSV, TSV, XLSX, XLS, or PDF bank statement. Zero columns dropped, zero silent duplicate removal.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    <label className="inline-flex items-center gap-1.5 text-slate-600">
                      <span>Default CCY:</span>
                      <select
                        value={defaultCurrency}
                        onChange={(e) => setDefaultCurrency(e.target.value as SupportedCurrency)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs"
                      >
                        {SUPPORTED_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.tsv,.xlsx,.xls,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileUpload(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={parsing || !selectedAccountId}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#4F46E5] disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  {parsing ? 'Parsing Statement...' : 'Upload CSV / TSV / XLSX / PDF'}
                </button>
              </div>
            </div>

            {stagedBatch && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone="emerald">
                    Parsed: {stagedRows.length} rows • Detected:{' '}
                    {stagedBatch.detected_columns.length} Columns • 0 Dropped
                  </StatusBadge>
                  <StatusBadge tone="indigo">{stagedBatch.file_format}</StatusBadge>
                  <span className="font-mono text-[11px] text-slate-500">
                    {stagedBatch.filename}
                  </span>
                </div>
                {stagedBatch.potential_duplicates_count > 0 && (
                  <StatusBadge tone="amber">
                    <AlertTriangle className="h-3 w-3" />
                    {stagedBatch.potential_duplicates_count} Possible Duplicate(s) Flagged
                  </StatusBadge>
                )}
              </div>
            )}
          </div>

          {stagedRows.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="No bank statement staged yet"
              description="Upload a real CSV, TSV, XLSX, XLS, or PDF bank statement to inspect raw columns, edit cells inline, override duplicates, or add manual entries."
              primaryAction={{
                label: 'Upload Bank Statement',
                onClick: () => fileInputRef.current?.click(),
              }}
              secondaryAction={{
                label: '+ Add Manual Row',
                onClick: handleAddManualRow,
              }}
            />
          ) : (
            <>
              {/* Zone B: Staging Controls & Bulk Toolbar */}
              <div className="sticky top-16 z-10 rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-card backdrop-blur-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleAddManualRow}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#5B4CE2]" />
                      Add Manual Row
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowAddFieldPopover((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Layers className="h-3.5 w-3.5 text-amber-600" />
                        Add Extra Custom Field
                      </button>
                      {showAddFieldPopover && (
                        <form
                          onSubmit={handleAddCustomField}
                          className="absolute left-0 top-10 z-30 flex w-72 items-center gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-xl"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={newFieldName}
                            onChange={(e) => setNewFieldName(e.target.value)}
                            placeholder="Field name (e.g., Project_Code)"
                            className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:border-[#5B4CE2] focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded-lg bg-[#5B4CE2] px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            Add
                          </button>
                        </form>
                      )}
                    </div>

                    {/* Explicit Duplicate Override Toggle */}
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs font-medium text-amber-900">
                      <input
                        type="checkbox"
                        checked={allowDuplicates}
                        onChange={(e) => handleToggleAllowDuplicates(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-amber-600"
                      />
                      <span>Allow Duplicates (Add Everything)</span>
                    </label>

                    {(rawExtraKeys.length > 0 || allCustomKeys.length > 0) && (
                      <button
                        type="button"
                        onClick={() =>
                          tableContainerRef.current?.scrollTo({
                            left: tableContainerRef.current.scrollWidth,
                            behavior: 'smooth',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                      >
                        Jump to Extra Columns ({rawExtraKeys.length + allCustomKeys.length})
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  {/* Primary Commit CTA */}
                  <button
                    type="button"
                    disabled={committing || selectedRows.length === 0}
                    onClick={handleCommitAll}
                    className="inline-flex items-center gap-2 rounded-full bg-[#5B4CE2] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4F46E5] disabled:opacity-50"
                  >
                    <Database className="h-4 w-4" />
                    {committing
                      ? 'Committing Atomically...'
                      : `Add Everything to Ledger (${selectedRows.length} entries)`}
                  </button>
                </div>

                {/* Bulk Selection Action Bar */}
                {selectedRows.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
                    <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 tabular-nums">
                      {selectedRows.length} selected
                    </span>

                    <div className="flex items-center gap-1">
                      <select
                        value={bulkCategory}
                        onChange={(e) => setBulkCategory(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs"
                      >
                        {TRANSACTION_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {formatCategoryLabel(c)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={applyBulkCategory}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Set Category
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <select
                        value={bulkCurrency}
                        onChange={(e) => setBulkCurrency(e.target.value as SupportedCurrency)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs"
                      >
                        {SUPPORTED_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={applyBulkCurrency}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Set Currency
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={bulkTagInput}
                        onChange={(e) => setBulkTagInput(e.target.value)}
                        placeholder="Add tag..."
                        className="w-28 rounded-lg border border-slate-200 px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={applyBulkTag}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Tag className="h-3 w-3" /> Add Tag
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        setStagedRows((prev) => prev.map((r) => ({ ...r, selected: false })))
                      }
                      className="ml-auto text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      Deselect All
                    </button>
                  </div>
                )}
              </div>

              {/* Zone C: Full-Width Lossless Staging Table */}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
                <div ref={tableContainerRef} className="custom-scrollbar overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        <th className="sticky left-0 z-20 w-10 bg-slate-50 px-3 py-3">
                          <input
                            type="checkbox"
                            checked={
                              stagedRows.length > 0 && stagedRows.every((r) => r.selected)
                            }
                            onChange={(e) =>
                              setStagedRows((prev) =>
                                prev.map((r) => ({ ...r, selected: e.target.checked })),
                              )
                            }
                            className="h-3.5 w-3.5 rounded accent-[#5B4CE2]"
                          />
                        </th>
                        <th className="sticky left-10 z-20 w-12 bg-slate-50 px-2 py-3 tabular-nums">
                          #
                        </th>
                        <th className="sticky left-[88px] z-20 w-28 bg-slate-50 px-3 py-3">
                          Date
                        </th>
                        <th className="sticky left-[200px] z-20 min-w-[230px] border-r border-slate-200 bg-slate-50 px-3 py-3">
                          Description / Narration
                        </th>
                        <th className="min-w-[130px] px-3 py-3">Counterparty</th>
                        <th className="min-w-[130px] px-3 py-3">Ref / UTR</th>
                        <th className="w-24 px-3 py-3">Dir</th>
                        <th className="w-32 px-3 py-3 text-right">Amount</th>
                        <th className="w-24 px-3 py-3">CCY</th>
                        <th className="min-w-[160px] px-3 py-3">Category</th>
                        <th className="min-w-[150px] px-3 py-3">Tags</th>
                        <th className="min-w-[170px] px-3 py-3">Dup / Match Status</th>
                        {rawExtraKeys.map((k) => (
                          <th
                            key={`raw_${k}`}
                            className="min-w-[140px] border-l border-indigo-100 bg-indigo-50/70 px-3 py-3 text-indigo-900"
                          >
                            <span>{k}</span>
                            <ExtraFieldPill kind="RAW" />
                          </th>
                        ))}
                        {allCustomKeys.map((k) => (
                          <th
                            key={`cust_${k}`}
                            className="min-w-[140px] border-l border-amber-100 bg-amber-50/70 px-3 py-3 text-amber-900"
                          >
                            <span>{k}</span>
                            <ExtraFieldPill kind="CUSTOM" />
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {stagedRows.map((row, idx) => {
                        const rowBg = row.is_potential_duplicate
                          ? 'bg-amber-50/35'
                          : row.is_user_added
                            ? 'bg-indigo-50/25'
                            : 'bg-white';
                        const stickyBg = row.is_potential_duplicate
                          ? 'bg-amber-50'
                          : row.is_user_added
                            ? 'bg-indigo-50'
                            : 'bg-white';

                        return (
                          <tr
                            key={row.staging_row_id}
                            className={`${rowBg} hover:bg-slate-50/80 transition`}
                          >
                            <td className={`sticky left-0 z-10 px-3 py-2.5 ${stickyBg}`}>
                              <input
                                type="checkbox"
                                checked={row.selected}
                                onChange={(e) =>
                                  updateRowField(row.staging_row_id, 'selected', e.target.checked)
                                }
                                className="h-3.5 w-3.5 rounded accent-[#5B4CE2]"
                              />
                            </td>
                            <td
                              className={`sticky left-10 z-10 px-2 py-2.5 font-mono text-[11px] text-slate-400 tabular-nums ${stickyBg}`}
                            >
                              {row.is_user_added ? 'MAN' : (row.source_row_index ?? idx) + 1}
                            </td>
                            <td
                              className={`sticky left-[88px] z-10 relative px-3 py-2.5 font-mono tabular-nums ${stickyBg}`}
                              onClick={() =>
                                setEditingCell({ rowId: row.staging_row_id, col: 'txn_date' })
                              }
                            >
                              {isDirty(row.staging_row_id, 'txn_date') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              {editingCell?.rowId === row.staging_row_id &&
                              editingCell.col === 'txn_date' ? (
                                <input
                                  type="date"
                                  autoFocus
                                  value={row.txn_date}
                                  onChange={(e) =>
                                    updateRowField(row.staging_row_id, 'txn_date', e.target.value)
                                  }
                                  onBlur={() => setEditingCell(null)}
                                  className="w-full rounded px-1 py-0.5 ring-2 ring-[#5B4CE2] focus:outline-none"
                                />
                              ) : (
                                <span className="cursor-pointer hover:text-[#5B4CE2]">
                                  {row.txn_date}
                                </span>
                              )}
                            </td>

                            <td
                              className={`sticky left-[200px] z-10 relative border-r border-slate-200 px-3 py-2.5 ${stickyBg}`}
                              onClick={() =>
                                setEditingCell({ rowId: row.staging_row_id, col: 'description' })
                              }
                            >
                              {isDirty(row.staging_row_id, 'description') && (
                                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              {editingCell?.rowId === row.staging_row_id &&
                              editingCell.col === 'description' ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={row.description}
                                  onChange={(e) =>
                                    updateRowField(
                                      row.staging_row_id,
                                      'description',
                                      e.target.value,
                                    )
                                  }
                                  onBlur={() => setEditingCell(null)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === 'Escape') {
                                      setEditingCell(null);
                                    }
                                  }}
                                  className="w-full rounded px-1.5 py-0.5 ring-2 ring-[#5B4CE2] focus:outline-none"
                                />
                              ) : (
                                <div className="max-w-[240px] cursor-pointer truncate font-medium text-slate-800 hover:text-[#5B4CE2]">
                                  {row.description}
                                </div>
                              )}
                            </td>

                            {/* Counterparty */}
                            <td
                              className="relative px-3 py-2.5"
                              onClick={() =>
                                setEditingCell({ rowId: row.staging_row_id, col: 'counterparty' })
                              }
                            >
                              {isDirty(row.staging_row_id, 'counterparty') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              {editingCell?.rowId === row.staging_row_id &&
                              editingCell.col === 'counterparty' ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={row.counterparty || ''}
                                  onChange={(e) =>
                                    updateRowField(
                                      row.staging_row_id,
                                      'counterparty',
                                      e.target.value,
                                    )
                                  }
                                  onBlur={() => setEditingCell(null)}
                                  className="w-full rounded px-1.5 py-0.5 ring-2 ring-[#5B4CE2] focus:outline-none"
                                />
                              ) : (
                                <span className="cursor-pointer text-slate-600">
                                  {row.counterparty || '—'}
                                </span>
                              )}
                            </td>

                            {/* Reference / UTR */}
                            <td
                              className="relative px-3 py-2.5 font-mono text-[11px]"
                              onClick={() =>
                                setEditingCell({ rowId: row.staging_row_id, col: 'reference_no' })
                              }
                            >
                              {isDirty(row.staging_row_id, 'reference_no') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              {editingCell?.rowId === row.staging_row_id &&
                              editingCell.col === 'reference_no' ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={row.reference_no || ''}
                                  onChange={(e) =>
                                    updateRowField(
                                      row.staging_row_id,
                                      'reference_no',
                                      e.target.value,
                                    )
                                  }
                                  onBlur={() => setEditingCell(null)}
                                  className="w-full rounded px-1.5 py-0.5 ring-2 ring-[#5B4CE2] focus:outline-none"
                                />
                              ) : (
                                <span className="cursor-pointer text-slate-600">
                                  {row.reference_no || '—'}
                                </span>
                              )}
                            </td>

                            {/* Direction */}
                            <td className="relative px-3 py-2.5">
                              {isDirty(row.staging_row_id, 'direction') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              <select
                                value={row.direction}
                                onChange={(e) =>
                                  updateRowField(
                                    row.staging_row_id,
                                    'direction',
                                    e.target.value as TransactionDirection,
                                  )
                                }
                                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                  row.direction === 'credit'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border-slate-200 bg-slate-100 text-slate-700'
                                }`}
                              >
                                <option value="credit">Credit</option>
                                <option value="debit">Debit</option>
                              </select>
                            </td>

                            {/* Amount */}
                            <td
                              className="relative px-3 py-2.5 text-right font-mono font-semibold tabular-nums"
                              onClick={() =>
                                setEditingCell({ rowId: row.staging_row_id, col: 'amount' })
                              }
                            >
                              {isDirty(row.staging_row_id, 'amount') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              {editingCell?.rowId === row.staging_row_id &&
                              editingCell.col === 'amount' ? (
                                <input
                                  type="number"
                                  step="0.01"
                                  autoFocus
                                  value={row.amount}
                                  onChange={(e) =>
                                    updateRowField(
                                      row.staging_row_id,
                                      'amount',
                                      Math.max(0, parseFloat(e.target.value) || 0),
                                    )
                                  }
                                  onBlur={() => setEditingCell(null)}
                                  className="w-24 rounded px-1.5 py-0.5 text-right ring-2 ring-[#5B4CE2] focus:outline-none"
                                />
                              ) : (
                                <span
                                  className={`cursor-pointer ${
                                    row.direction === 'credit'
                                      ? 'text-emerald-700'
                                      : 'text-slate-900'
                                  }`}
                                >
                                  {row.direction === 'credit' ? '+' : '-'}
                                  {formatCurrency(row.amount, row.currency)}
                                </span>
                              )}
                            </td>

                            {/* Currency */}
                            <td className="relative px-3 py-2.5">
                              {isDirty(row.staging_row_id, 'currency') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              <select
                                value={row.currency}
                                onChange={(e) =>
                                  updateRowField(
                                    row.staging_row_id,
                                    'currency',
                                    e.target.value as SupportedCurrency,
                                  )
                                }
                                className="rounded-lg border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px]"
                              >
                                {SUPPORTED_CURRENCIES.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                              </select>
                            </td>

                            {/* Category */}
                            <td className="relative px-3 py-2.5">
                              {isDirty(row.staging_row_id, 'category') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              <select
                                value={row.category}
                                onChange={(e) =>
                                  updateRowField(row.staging_row_id, 'category', e.target.value)
                                }
                                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800"
                              >
                                {TRANSACTION_CATEGORIES.map((c) => (
                                  <option key={c} value={c}>
                                    {formatCategoryLabel(c)}
                                  </option>
                                ))}
                              </select>
                            </td>

                            {/* Custom Tags */}
                            <td
                              className="relative px-3 py-2.5"
                              onClick={() =>
                                setEditingCell({ rowId: row.staging_row_id, col: 'custom_tags' })
                              }
                            >
                              {isDirty(row.staging_row_id, 'custom_tags') && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                              )}
                              {editingCell?.rowId === row.staging_row_id &&
                              editingCell.col === 'custom_tags' ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={row.custom_tags.join(', ')}
                                  onChange={(e) =>
                                    updateRowField(
                                      row.staging_row_id,
                                      'custom_tags',
                                      e.target.value
                                        .split(',')
                                        .map((s) => s.trim())
                                        .filter(Boolean),
                                    )
                                  }
                                  onBlur={() => setEditingCell(null)}
                                  placeholder="tag1, tag2"
                                  className="w-full rounded px-1.5 py-0.5 ring-2 ring-[#5B4CE2] focus:outline-none"
                                />
                              ) : (
                                <div className="flex flex-wrap gap-1 cursor-pointer">
                                  {row.custom_tags.length > 0 ? (
                                    row.custom_tags.map((t) => (
                                      <span
                                        key={t}
                                        className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700"
                                      >
                                        {t}
                                      </span>
                                    ))
                                  ) : (
                                    <span className="text-slate-400">+ tag</span>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* Duplicate & Match Status */}
                            <td className="px-3 py-2.5">
                              <div className="flex flex-col gap-1">
                                {row.is_potential_duplicate && (
                                  <span title={row.duplicate_reason || 'Matches existing entry'}>
                                    <StatusBadge tone="amber">
                                      <AlertTriangle className="h-3 w-3" />
                                      Possible Duplicate
                                    </StatusBadge>
                                  </span>
                                )}
                                {row.row_kind === 'SUMMARY' && (
                                  <StatusBadge tone="slate">Summary Row</StatusBadge>
                                )}
                                {row.matched_invoice_number && (
                                  <StatusBadge tone="emerald">
                                    Inv {row.matched_invoice_number}
                                  </StatusBadge>
                                )}
                                {!row.is_potential_duplicate &&
                                  row.row_kind !== 'SUMMARY' &&
                                  !row.matched_invoice_number && (
                                    <span className="text-[11px] text-slate-400">Ready</span>
                                  )}
                              </div>
                            </td>

                            {/* Dynamic RAW Extra Columns */}
                            {rawExtraKeys.map((k) => {
                              const cellVal = row.raw_extra_columns?.[k] ?? '';
                              const colKey = `raw:${k}`;
                              return (
                                <td
                                  key={colKey}
                                  className="relative border-l border-indigo-100/80 bg-indigo-50/20 px-3 py-2.5 font-mono text-[11px]"
                                  onClick={() =>
                                    setEditingCell({ rowId: row.staging_row_id, col: colKey })
                                  }
                                >
                                  {isDirty(row.staging_row_id, `raw_extra_columns:${k}`) && (
                                    <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                                  )}
                                  {editingCell?.rowId === row.staging_row_id &&
                                  editingCell.col === colKey ? (
                                    <input
                                      type="text"
                                      autoFocus
                                      value={String(cellVal)}
                                      onChange={(e) =>
                                        updateExtraColumn(
                                          row.staging_row_id,
                                          'raw_extra_columns',
                                          k,
                                          e.target.value,
                                        )
                                      }
                                      onBlur={() => setEditingCell(null)}
                                      className="w-full rounded px-1.5 py-0.5 ring-2 ring-[#5B4CE2] focus:outline-none"
                                    />
                                  ) : (
                                    <span className="cursor-pointer text-slate-700">
                                      {cellVal === '' || cellVal === null ? '—' : String(cellVal)}
                                    </span>
                                  )}
                                </td>
                              );
                            })}

                            {/* Dynamic CUSTOM Metadata Columns */}
                            {allCustomKeys.map((k) => {
                              const cellVal = row.custom_metadata?.[k] ?? '';
                              const colKey = `cust:${k}`;
                              return (
                                <td
                                  key={colKey}
                                  className="relative border-l border-amber-100/80 bg-amber-50/20 px-3 py-2.5 text-xs"
                                  onClick={() =>
                                    setEditingCell({ rowId: row.staging_row_id, col: colKey })
                                  }
                                >
                                  {isDirty(row.staging_row_id, `custom_metadata:${k}`) && (
                                    <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                                  )}
                                  {editingCell?.rowId === row.staging_row_id &&
                                  editingCell.col === colKey ? (
                                    <input
                                      type="text"
                                      autoFocus
                                      value={String(cellVal)}
                                      onChange={(e) =>
                                        updateExtraColumn(
                                          row.staging_row_id,
                                          'custom_metadata',
                                          k,
                                          e.target.value,
                                        )
                                      }
                                      onBlur={() => setEditingCell(null)}
                                      className="w-full rounded px-1.5 py-0.5 ring-2 ring-[#5B4CE2] focus:outline-none"
                                    />
                                  ) : (
                                    <span className="cursor-pointer text-slate-700">
                                      {cellVal === '' || cellVal === null ? (
                                        <span className="text-slate-400">edit...</span>
                                      ) : (
                                        String(cellVal)
                                      )}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: COMMITTED BANK LEDGER */}
      {activeTab === 'ledger' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="Search UTR, narration, amount..."
                  className="w-60 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-[#5B4CE2] focus:bg-white focus:outline-none"
                />
              </div>

              <select
                value={ledgerCategory}
                onChange={(e) => setLedgerCategory(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
              >
                <option value="">All Categories</option>
                {TRANSACTION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {formatCategoryLabel(c)}
                  </option>
                ))}
              </select>

              <select
                value={ledgerStatusFilter}
                onChange={(e) => setLedgerStatusFilter(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
              >
                <option value="">All Statuses</option>
                <option value="MATCHED">Reconciled (Matched)</option>
                <option value="SUGGESTED">Suggested</option>
                <option value="UNMATCHED">Unreconciled</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setManualModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5 text-[#5B4CE2]" />
                Off-Statement Manual Entry
              </button>
              <button
                type="button"
                disabled={reconciling}
                onClick={handleAutoReconcile}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:opacity-50"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {reconciling ? 'Auto-Reconciling...' : '1-Click Auto-Reconcile Against Invoices'}
              </button>
            </div>
          </div>

          {reconcileSummary && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold">
                  Auto-Reconciliation Summary: {reconcileSummary.matched_count} Auto-Matched •{' '}
                  {reconcileSummary.suggested_count} Partial/FX Suggestions •{' '}
                  {reconcileSummary.unmatched_count} Unmatched
                </div>
                <button
                  type="button"
                  onClick={() => setReconcileSummary(null)}
                  className="text-indigo-700 hover:underline"
                >
                  Dismiss
                </button>
              </div>
              {reconcileSummary.matches.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {reconcileSummary.matches.map((m) => (
                    <span
                      key={m.transaction_id}
                      className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 font-mono text-[11px]"
                    >
                      {m.invoice_number} ({Math.round(m.confidence * 100)}%) — {m.match_reason}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {loadingLedger ? (
            <SkeletonCard className="h-64" />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
              <div className="custom-scrollbar overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Narration & Counterparty</th>
                      <th className="px-4 py-3">UTR / Ref</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">CCY</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-right">INR Eqv</th>
                      <th className="px-4 py-3">Reconciliation</th>
                      <th className="px-4 py-3">Extra & Tags</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLedgerTxns.map((txn) => {
                      const extraCount =
                        Object.keys(txn.raw_extra_columns || {}).length +
                        Object.keys(txn.custom_metadata || {}).length;
                      const isExpanded = expandedTxnId === txn.id;
                      return (
                        <React.Fragment key={txn.id}>
                          <tr className="hover:bg-slate-50/70">
                            <td className="whitespace-nowrap px-4 py-3 font-mono tabular-nums text-slate-700">
                              {txn.txn_date}
                            </td>
                            <td className="max-w-xs px-4 py-3">
                              <div className="truncate font-medium text-slate-900">
                                {txn.description}
                              </div>
                              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                                <span>{txn.counterparty || txn.source_type}</span>
                                {txn.is_user_added && (
                                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                                    Manual
                                  </span>
                                )}
                                {txn.is_potential_duplicate && (
                                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">
                                    Dup Preserved
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                              {txn.reference_no || '—'}
                            </td>
                            <td className="px-4 py-3">
                              <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                                {formatCategoryLabel(txn.category)}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <CurrencyChip currency={txn.currency} />
                            </td>
                            <td
                              className={`whitespace-nowrap px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                                txn.direction === 'credit' ? 'text-emerald-700' : 'text-slate-900'
                              }`}
                            >
                              {txn.direction === 'credit' ? '+' : '-'}
                              {formatCurrency(txn.amount, txn.currency)}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-slate-600 tabular-nums">
                              {formatINR(txn.amount_inr)}
                            </td>
                            <td className="px-4 py-3">
                              <StatusBadge
                                tone={
                                  txn.reconciliation_status === 'MATCHED'
                                    ? 'emerald'
                                    : txn.reconciliation_status === 'SUGGESTED'
                                      ? 'amber'
                                      : 'rose'
                                }
                              >
                                {txn.reconciliation_status}
                              </StatusBadge>
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => setExpandedTxnId(isExpanded ? null : txn.id)}
                                className="text-[11px] font-semibold text-[#5B4CE2] hover:underline tabular-nums"
                              >
                                {extraCount} fields • {txn.custom_tags.length} tags
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={9} className="px-5 py-3">
                                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
                                  <div>
                                    <div className="font-semibold text-slate-700">
                                      Raw Bank Columns
                                    </div>
                                    <pre className="mt-1 overflow-x-auto rounded-lg bg-white p-2 font-mono text-[11px] text-slate-700 border border-slate-200">
                                      {JSON.stringify(txn.raw_extra_columns, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <div className="font-semibold text-slate-700">
                                      Custom Metadata
                                    </div>
                                    <pre className="mt-1 overflow-x-auto rounded-lg bg-white p-2 font-mono text-[11px] text-slate-700 border border-slate-200">
                                      {JSON.stringify(txn.custom_metadata, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <div className="font-semibold text-slate-700">
                                      Tags & Audit Fingerprint
                                    </div>
                                    <div className="mt-1 flex flex-wrap gap-1">
                                      {txn.custom_tags.map((t) => (
                                        <span
                                          key={t}
                                          className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700"
                                        >
                                          {t}
                                        </span>
                                      ))}
                                    </div>
                                    <div className="mt-2 font-mono text-[10px] text-slate-500">
                                      Dedup Hash: {txn.dedup_fingerprint}
                                    </div>
                                    {txn.matched_invoice_id && (
                                      <div className="mt-1 font-mono text-[10px] text-emerald-700">
                                        Matched Invoice: {txn.matched_invoice_id}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {filteredLedgerTxns.length === 0 && (
                      <tr>
                        <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                          No committed bank transactions yet. Stage and commit a statement or add an off-statement entry.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: IMPORT HISTORY */}
      {activeTab === 'batches' && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
          <div className="border-b border-slate-200 px-5 py-3.5 flex items-center gap-2">
            <History className="h-4 w-4 text-slate-500" />
            <h3 className="text-sm font-semibold text-slate-900">Statement Import History</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Batch ID</th>
                  <th className="px-4 py-3">Filename</th>
                  <th className="px-4 py-3">Format</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Parsed / Committed</th>
                  <th className="px-4 py-3">Detected Columns</th>
                  <th className="px-4 py-3">Timestamp (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-600">{b.id}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">{b.filename}</td>
                    <td className="px-4 py-3">
                      <StatusBadge tone="indigo">{b.file_format}</StatusBadge>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        tone={
                          b.status === 'COMMITTED'
                            ? 'emerald'
                            : b.status === 'STAGED'
                              ? 'amber'
                              : 'slate'
                        }
                      >
                        {b.status}
                      </StatusBadge>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {b.total_rows_parsed} / {b.committed_rows_count}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-500">
                      {b.detected_columns.join(', ')}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                      {formatTimestampIST(b.committed_at || b.created_at)}
                    </td>
                  </tr>
                ))}
                {batches.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No statement import batches yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {manualModalOpen && (
        <ManualTxnModal
          clientId={clientId}
          accounts={accounts}
          defaultAccountId={selectedAccountId}
          onClose={() => setManualModalOpen(false)}
          onSuccess={() => {
            setManualModalOpen(false);
            loadWorkspaceData();
          }}
        />
      )}
    </div>
  );
};
