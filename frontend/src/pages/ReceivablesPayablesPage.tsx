import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Bell, CheckCircle2, Clock, Eye, RefreshCw } from 'lucide-react';
import { ApiError } from '../api/client';
import { getArApAgeing } from '../api/cockpit';
import { CurrencyChip, StatusBadge } from '../components/Badge';
import {
  ConsentShieldCard,
  EmptyState,
  ErrorBanner,
  SkeletonCard,
} from '../components/FeedbackStates';
import { useRole } from '../context/RoleContext';
import { AgeingBuckets, ArApAgeingResponse, InvoiceDirection } from '../types';
import { formatCurrency, formatDateShort, formatINR } from '../utils/format';

const BUCKET_META = [
  { key: 'current_0_30' as const, label: '0–30 Days (Current)', color: 'bg-emerald-500' },
  { key: 'days_31_60' as const, label: '31–60 Days', color: 'bg-amber-400' },
  { key: 'days_61_90' as const, label: '61–90 Days', color: 'bg-orange-500' },
  { key: 'days_90_plus' as const, label: '90+ Days Critical', color: 'bg-rose-500' },
];

const AgeingCard: React.FC<{ title: string; buckets: AgeingBuckets; subtitle: string }> = ({
  title,
  buckets,
  subtitle,
}) => {
  const total = buckets.total;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500">{subtitle}</p>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-xs text-slate-400">Total Open</div>
          <div className="text-xl font-bold text-slate-900">{formatINR(buckets.total)}</div>
        </div>
      </div>

      {/* Stacked Proportional Track */}
      <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
        {total > 0 &&
          BUCKET_META.map((b) => {
            const pct = (buckets[b.key] / total) * 100;
            if (pct <= 0) return null;
            return <div key={b.key} style={{ width: `${pct}%` }} className={b.color} />;
          })}
      </div>

      {/* 4 Bucket Breakdown Cards */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {BUCKET_META.map((b) => {
          const pct = total > 0 ? (buckets[b.key] / total) * 100 : 0;
          return (
            <div
              key={b.key}
              className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs tabular-nums"
            >
              <div className="flex items-center gap-1.5 text-slate-500">
                <span className={`h-2 w-2 rounded-full ${b.color}`} />
                <span className="truncate">{b.label}</span>
              </div>
              <div className="mt-1.5 text-sm font-bold text-slate-900">
                {formatINR(buckets[b.key])}
              </div>
              <div className="text-[11px] text-slate-400">{pct.toFixed(1)}%</div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ReceivablesPayablesPage: React.FC = () => {
  const { clientId, clientsLoading, setViewMode, openSetupModal, workspaceVersion } = useRole();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialDir = (searchParams.get('direction') as 'ALL' | InvoiceDirection) || 'ALL';

  const [direction, setDirection] = useState<'ALL' | InvoiceDirection>(initialDir);
  const [data, setData] = useState<ArApAgeingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [remindedIds, setRemindedIds] = useState<Set<string>>(new Set());

  const loadAgeing = useCallback(async () => {
    if (!clientId) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await getArApAgeing(clientId, direction);
      setData(res);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId, direction, workspaceVersion]);

  useEffect(() => {
    if (clientsLoading && !clientId) return;
    loadAgeing();
  }, [clientsLoading, clientId, loadAgeing]);

  if (error instanceof ApiError && error.status === 403) {
    return (
      <ConsentShieldCard
        code={error.code}
        message={error.message}
        title="AR / AP Ageing Restricted"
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
        icon={Clock}
        title="No organization configured yet"
        description="Create your business profile first to track customer receivables (AR), vendor payables (AP), ageing buckets, and priority collection actions."
        primaryAction={{
          label: '+ Setup Organization & Bank Account',
          onClick: () => openSetupModal('org'),
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Direction Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-card">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Receivables & Payables Ageing Intelligence
          </h2>
          <p className="text-xs text-slate-500">
            As of {data ? formatDateShort(data.as_of_date) : '—'} • Multi-currency outstanding normalized to INR
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-1">
            {(['ALL', 'RECEIVABLE', 'PAYABLE'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirection(d)}
                className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                  direction === d
                    ? 'bg-white text-[#4F46E5] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d === 'ALL' ? 'All (AR & AP)' : d === 'RECEIVABLE' ? 'Receivables (AR)' : 'Payables (AP)'}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadAgeing}
            className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error !== null && <ErrorBanner error={error} onRetry={loadAgeing} />}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SkeletonCard className="h-52" />
          <SkeletonCard className="h-52" />
        </div>
      ) : (
        data && (
          <>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {direction !== 'PAYABLE' && (
                <AgeingCard
                  title="Accounts Receivable (AR)"
                  subtitle="Customer collections awaiting settlement"
                  buckets={data.receivables_buckets}
                />
              )}
              {direction !== 'RECEIVABLE' && (
                <AgeingCard
                  title="Accounts Payable (AP)"
                  subtitle="Supplier bills & statutory obligations"
                  buckets={data.payables_buckets}
                />
              )}
            </div>

            {/* Priority Collection / Settlement Queue */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-[#5B4CE2]" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Priority Overdue & Due-Soon Queue ({data.priority_queue.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/invoices')}
                  className="text-xs font-semibold text-[#4F46E5] hover:underline"
                >
                  Open Invoice OCR Studio →
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Invoice #</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Counterparty</th>
                      <th className="px-4 py-3">Due Date</th>
                      <th className="px-4 py-3">Overdue</th>
                      <th className="px-4 py-3 text-right">Outstanding</th>
                      <th className="px-4 py-3 text-right">INR Equivalent</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.priority_queue.map((item) => {
                      const reminded = remindedIds.has(item.invoice_id);
                      return (
                        <tr key={item.invoice_id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                            {item.invoice_number}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge
                              tone={item.direction === 'RECEIVABLE' ? 'indigo' : 'amber'}
                            >
                              {item.direction}
                            </StatusBadge>
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-800">
                            {item.counterparty_name}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 tabular-nums">
                            {item.due_date || '—'}
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge
                              tone={
                                item.days_overdue > 30
                                  ? 'rose'
                                  : item.days_overdue > 0
                                    ? 'amber'
                                    : 'emerald'
                              }
                            >
                              {item.days_overdue > 0
                                ? `${item.days_overdue}d overdue`
                                : 'Current'}
                            </StatusBadge>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            <div className="inline-flex items-center gap-1.5">
                              <CurrencyChip currency={item.currency} />
                              <span className="font-mono font-semibold text-slate-900">
                                {formatCurrency(item.outstanding_amount, item.currency)}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                            {formatINR(item.outstanding_inr)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {item.direction === 'RECEIVABLE' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRemindedIds((prev) => new Set(prev).add(item.invoice_id))
                                  }
                                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                                    reminded
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-[#5B4CE2] text-white hover:bg-[#4F46E5]'
                                  }`}
                                >
                                  {reminded ? (
                                    <>
                                      <CheckCircle2 className="h-3 w-3" /> Reminded
                                    </>
                                  ) : (
                                    <>
                                      <Bell className="h-3 w-3" /> Send Reminder
                                    </>
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/invoices?inspect=${item.invoice_id}`)}
                                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  <Eye className="h-3 w-3" /> Inspect & Pay
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {data.priority_queue.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                          All invoices in this filter are settled.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
};
