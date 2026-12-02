import React, { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { createManualTransactions } from '../api/statements';
import {
  AccountRecord,
  ManualTransactionBulkResponse,
  ScalarValue,
  SupportedCurrency,
  TransactionDirection,
} from '../types';
import { SUPPORTED_CURRENCIES, TRANSACTION_CATEGORIES, formatCategoryLabel } from '../utils/format';
import { ErrorBanner } from './FeedbackStates';

interface ManualTxnModalProps {
  clientId: string;
  accounts: AccountRecord[];
  defaultAccountId: string;
  onClose: () => void;
  onSuccess: (res: ManualTransactionBulkResponse) => void;
}

export const ManualTxnModal: React.FC<ManualTxnModalProps> = ({
  clientId,
  accounts,
  defaultAccountId,
  onClose,
  onSuccess,
}) => {
  const [accountId, setAccountId] = useState(defaultAccountId || accounts[0]?.id || '');
  const [txnDate, setTxnDate] = useState(new Date().toISOString().slice(0, 10));
  const [direction, setDirection] = useState<TransactionDirection>('debit');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<SupportedCurrency>('INR');
  const [category, setCategory] = useState('LOGISTICS_FREIGHT');
  const [description, setDescription] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [referenceNo, setReferenceNo] = useState('');
  const [tagsRaw, setTagsRaw] = useState('off-statement, manual');
  const [notes, setNotes] = useState('');
  const [metaPairs, setMetaPairs] = useState<Array<{ key: string; value: string }>>([
    { key: 'Voucher_No', value: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) {
      setError(new Error('Please select a bank / cash account first.'));
      return;
    }
    const numericAmount = parseFloat(amount);
    if (!description.trim() || Number.isNaN(numericAmount) || numericAmount < 0) {
      setError(new Error('Please enter a valid description and non-negative amount.'));
      return;
    }

    const customMetadata: Record<string, ScalarValue> = {};
    for (const pair of metaPairs) {
      if (pair.key.trim() && pair.value.trim()) {
        customMetadata[pair.key.trim()] = pair.value.trim();
      }
    }

    const customTags = tagsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setSubmitting(true);
    setError(null);
    try {
      const res = await createManualTransactions({
        client_id: clientId,
        account_id: accountId,
        entries: [
          {
            txn_date: txnDate,
            value_date: txnDate,
            description: description.trim(),
            counterparty: counterparty.trim() || null,
            reference_no: referenceNo.trim() || null,
            direction,
            amount: numericAmount,
            currency,
            category,
            raw_extra_columns: customMetadata,
            custom_tags: customTags,
            custom_metadata: customMetadata,
            notes: notes.trim() || null,
          },
        ],
      });
      onSuccess(res);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Add Off-Statement Manual Entry"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Add Off-Statement Manual Entry
            </h3>
            <p className="text-xs text-slate-500">
              Record petty cash, cash vouchers, or unbanked adjustments with custom metadata
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5 text-xs">
          {error !== null && <ErrorBanner error={error} />}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Bank / Cash Account</span>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.bank_name} ({a.account_number_masked} • {a.currency})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">Transaction Date</span>
              <input
                type="date"
                value={txnDate}
                onChange={(e) => setTxnDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900"
                required
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Description / Narration *</span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g., Cash petty logistics & customs clearance"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              required
            />
          </label>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Direction</span>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as TransactionDirection)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              >
                <option value="debit">Debit (Outflow)</option>
                <option value="credit">Credit (Inflow)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">Amount</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                required
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">Currency</span>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium text-slate-700">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              >
                {TRANSACTION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {formatCategoryLabel(c)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Counterparty</span>
              <input
                type="text"
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                placeholder="Vendor or customer name"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Reference / Voucher No</span>
              <input
                type="text"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="MAN-2026-1201"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Custom Tags (comma-separated)</span>
              <input
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Notes</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Audit note..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
              />
            </label>
          </div>

          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700">Extra Custom Metadata Fields</span>
              <button
                type="button"
                onClick={() => setMetaPairs((p) => [...p, { key: '', value: '' }])}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5B4CE2] hover:underline"
              >
                <Plus className="h-3 w-3" /> Add Field
              </button>
            </div>
            {metaPairs.map((pair, idx) => (
              <div key={idx} className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={pair.key}
                  onChange={(e) =>
                    setMetaPairs((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item)),
                    )
                  }
                  placeholder="Field Key (e.g., Cost_Center)"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                />
                <input
                  type="text"
                  value={pair.value}
                  onChange={(e) =>
                    setMetaPairs((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, value: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="Value"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-full bg-[#5B4CE2] px-5 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:opacity-60"
            >
              {submitting ? 'Committing...' : 'Add Entry to Ledger'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
