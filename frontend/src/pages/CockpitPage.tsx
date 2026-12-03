import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  Bell,
  Building2,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  FileText,
  Flame,
  Info,
  Landmark,
  Layers,
  Plus,
  Receipt,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { getArApAgeing, getBusinessInsights, getCockpitSummary } from '../api/cockpit';
import { getCashflowForecast } from '../api/forecast';
import { deleteAccount, getTransactions } from '../api/statements';
import { CashForecastChart } from '../components/CashForecastChart';
import {
  ConsentShieldCard,
  ErrorBanner,
  SkeletonCard,
  SkeletonChartCard,
} from '../components/FeedbackStates';
import { ActionKpiCard, HeroKpiCard, SiblingKpiCard } from '../components/KpiCard';
import { useRole } from '../context/RoleContext';
import {
  ArApAgeingResponse,
  BusinessInsightsResponse,
  CashflowForecastResponse,
  CockpitSummaryResponse,
  TransactionRecord,
} from '../types';
import { formatCategoryLabel, formatDateShort, formatINR } from '../utils/format';

export const CockpitPage: React.FC = () => {
  const {
    clientId,
    clientsLoading,
    activeClient,
    setViewMode,
    openSetupModal,
    workspaceVersion,
    bumpWorkspaceVersion,
  } = useRole();
  const navigate = useNavigate();

  const [horizon, setHorizon] = useState<30 | 180>(30);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [reminderToast, setReminderToast] = useState<string | null>(null);

  const [cockpit, setCockpit] = useState<CockpitSummaryResponse | null>(null);
  const [forecast, setForecast] = useState<CashflowForecastResponse | null>(null);
  const [ageing, setAgeing] = useState<ArApAgeingResponse | null>(null);
  const [insights, setInsights] = useState<BusinessInsightsResponse | null>(null);
  const [txns, setTxns] = useState<TransactionRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [deletingAccountId, setDeletingAccountId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!clientId) {
      setCockpit(null);
      setForecast(null);
      setAgeing(null);
      setInsights(null);
      setTxns([]);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [cData, fData, aData, iData, tData] = await Promise.all([
        getCockpitSummary(clientId, 'INR'),
        getCashflowForecast(clientId, horizon),
        getArApAgeing(clientId, 'ALL'),
        getBusinessInsights(clientId, 90),
        getTransactions({ clientId, limit: 100 }),
      ]);
      setCockpit(cData);
      setForecast(fData);
      setAgeing(aData);
      setInsights(iData);
      setTxns(tData.transactions);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId, horizon, workspaceVersion]);

  useEffect(() => {
    if (clientsLoading && !clientId) return;
    loadData();
  }, [clientsLoading, clientId, loadData]);

  const handleDeleteAccount = async (accountId: string, bankName: string) => {
    if (!window.confirm(`Remove bank account "${bankName}" and its ledger entries?`)) return;
    setDeletingAccountId(accountId);
    setError(null);
    try {
      await deleteAccount(accountId);
      bumpWorkspaceVersion();
      await loadData();
    } catch (err) {
      setError(err);
    } finally {
      setDeletingAccountId(null);
    }
  };

  const actionMetrics = useMemo(() => {
    const overdueAR = (ageing?.priority_queue || []).filter(
      (i) => i.direction === 'RECEIVABLE' && i.days_overdue > 0,
    );
    const overdueAP = (ageing?.priority_queue || []).filter(
      (i) => i.direction === 'PAYABLE' && i.days_overdue > 0,
    );
    const overdueArSum =
      overdueAR.length > 0
        ? overdueAR.reduce((acc, i) => acc + i.outstanding_inr, 0)
        : ageing
          ? ageing.receivables_buckets.days_31_60 +
            ageing.receivables_buckets.days_61_90 +
            ageing.receivables_buckets.days_90_plus
          : 0;
    const overdueApSum =
      overdueAP.length > 0
        ? overdueAP.reduce((acc, i) => acc + i.outstanding_inr, 0)
        : ageing
          ? ageing.payables_buckets.days_31_60 +
            ageing.payables_buckets.days_61_90 +
            ageing.payables_buckets.days_90_plus
          : 0;

    const unmatchedTxns = txns.filter((t) => t.reconciliation_status === 'UNMATCHED');
    const unmatchedSum = unmatchedTxns.reduce((acc, t) => acc + t.amount_inr, 0);

    return {
      overdueArCount: overdueAR.length,
      overdueArSum,
      overdueApCount: overdueAP.length,
      overdueApSum,
      unmatchedCount: unmatchedTxns.length,
      unmatchedSum,
    };
  }, [ageing, txns]);

  const runwayDisplay = useMemo(() => {
    if (!cockpit) {
      return {
        value: '—',
        unit: undefined,
        badgeText: 'No Outflows Yet',
        badgeTone: 'slate' as const,
      };
    }

    const netBurn = cockpit.net_burn_inr ?? Math.max(0, cockpit.period_30d.outflows_inr - cockpit.period_30d.inflows_inr);
    if (cockpit.period_30d.inflows_inr >= cockpit.period_30d.outflows_inr && netBurn === 0) {
      return {
        value: 'Cash-Flow Positive',
        unit: undefined,
        badgeText: 'Self-Sustaining',
        badgeTone: 'emerald' as const,
      };
    }

    const months =
      cockpit.runway_months !== undefined && cockpit.runway_months !== null
        ? cockpit.runway_months
        : netBurn > 0
          ? Math.max(0, cockpit.total_cash_balance_inr / netBurn)
          : null;

    if (months === null || !Number.isFinite(months)) {
      return {
        value: '—',
        unit: undefined,
        badgeText: 'No Burn',
        badgeTone: 'slate' as const,
      };
    }

    return {
      value: months.toFixed(1),
      unit: 'Months',
      badgeText: months >= 6 ? 'Healthy Buffer' : 'Tight Buffer',
      badgeTone: (months >= 6 ? 'emerald' : 'amber') as 'emerald' | 'amber',
    };
  }, [cockpit]);

  const breakdownBars = useMemo(() => {
    const rev = insights?.revenue_total_inr ?? cockpit?.period_30d.inflows_inr ?? 0;
    const exp = insights?.expense_total_inr ?? cockpit?.period_30d.outflows_inr ?? 0;
    const hasOperatingData = rev > 0 || exp > 0;
    const surplus = Math.max(0, rev - exp);
    const totalBase = Math.max(rev, exp, 1);

    // Derive real domestic vs FX/export inflow split from actual credit transactions
    const creditTxns = txns.filter((t) => t.direction === 'credit');
    const totalCreditInr = creditTxns.reduce((acc, t) => acc + t.amount_inr, 0);
    const fxOrExportInr = creditTxns
      .filter((t) => t.currency !== 'INR' || t.category === 'EXPORT_RECEIPT')
      .reduce((acc, t) => acc + t.amount_inr, 0);

    const hasInflowMix = rev > 0 && totalCreditInr > 0;
    const fxShare = hasInflowMix ? Math.round((fxOrExportInr / totalCreditInr) * 100) : 0;
    const domesticShare = hasInflowMix ? Math.max(0, 100 - fxShare) : 0;

    // Derive real cost driver split from insights.top_cost_drivers
    const topDriver = insights?.top_cost_drivers?.[0];
    const primaryDriverAmt = topDriver?.amount_inr ?? 0;
    const otherExpenseAmt = Math.max(0, exp - primaryDriverAmt);
    const primaryDriverPct = exp > 0 ? (primaryDriverAmt / totalBase) * 100 : 0;
    const otherExpensePct = exp > 0 ? (otherExpenseAmt / totalBase) * 100 : 0;
    const surplusPct = rev > 0 ? (surplus / totalBase) * 100 : 0;

    const netProfit = rev - exp;
    const rawMargin =
      insights && Number.isFinite(insights.operating_margin_pct) && rev > 0
        ? insights.operating_margin_pct
        : rev > 0
          ? (netProfit / rev) * 100
          : 0;
    const netMargin = Number.isFinite(rawMargin) ? rawMargin : 0;

    return {
      hasOperatingData,
      hasInflowMix,
      rev,
      exp,
      surplus,
      domesticShare,
      fxShare,
      topDriverLabel: topDriver ? formatCategoryLabel(topDriver.category) : 'Primary Expenses',
      primaryDriverAmt,
      otherExpenseAmt,
      primaryDriverPct,
      otherExpensePct,
      surplusPct,
      netProfit,
      netMargin,
    };
  }, [insights, cockpit, txns]);

  if (error instanceof ApiError && error.status === 403) {
    return (
      <ConsentShieldCard
        code={error.code}
        message={error.message}
        title="MSME Cockpit Restricted in Current Role"
        primaryCtaLabel="Switch to MSME Digital CFO"
        onPrimaryCta={() => setViewMode('msme')}
        secondaryCtaLabel="Open RM Portfolio 360"
        onSecondaryCta={() => navigate('/rm-portfolio')}
      />
    );
  }

  if ((clientsLoading && !clientId) || (loading && !cockpit && Boolean(clientId))) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="space-y-5 xl:col-span-9">
            <SkeletonChartCard />
          </div>
          <div className="xl:col-span-3">
            <SkeletonCard className="h-72" />
          </div>
        </div>
      </div>
    );
  }

  if (error && !cockpit) {
    return <ErrorBanner error={error} onRetry={loadData} />;
  }

  const showOnboardingHero =
    !clientId ||
    (cockpit !== null &&
      cockpit.accounts.length === 0 &&
      cockpit.period_30d.transaction_count === 0);

  if (showOnboardingHero) {
    const onboardingSteps = [
      {
        step: '1. Configure Business & Bank Account',
        description: clientId
          ? `Link your primary operating bank or EEFC FX account for ${activeClient?.business_name || 'your organization'}.`
          : 'Create your organization profile (GSTIN, turnover, base currency) and link your first bank or FX account.',
        cta: clientId ? 'Add Bank Account' : 'Setup Organization & Bank Account',
        icon: Building2,
        onClick: () => openSetupModal(clientId ? 'account' : 'org'),
        highlight: true,
      },
      {
        step: '2. Import Bank Statements ("Add Everything")',
        description:
          'Upload real CSV, TSV, XLSX, XLS, or PDF bank statements with lossless column staging, inline edits, and auto-reconciliation.',
        cta: 'Open Bank Importer',
        icon: FileSpreadsheet,
        onClick: () => navigate('/bank-import'),
        highlight: false,
      },
      {
        step: '3. Upload Client Invoices (PDF/Image OCR)',
        description:
          'Drag and drop one or multiple PDF/PNG/JPG invoices for automated OCR extraction, date normalization, and UTR matching.',
        cta: 'Open Invoice OCR Studio',
        icon: FileText,
        onClick: () => navigate('/invoices'),
        highlight: false,
      },
      {
        step: '4. Live FX Rates & Conversion Advisor',
        description:
          'View live Frankfurter ECB FX spot rates, 14-day Ridge ML projections, optimal conversion dates, and IST trading session spreads.',
        cta: 'Open FX Studio',
        icon: TrendingUp,
        onClick: () => navigate('/fx-studio'),
        highlight: false,
      },
    ];

    return (
      <div className="space-y-6">
        <div className="rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#13265A] to-[#1E3A8A] p-7 text-white shadow-card">
          <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-center">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold text-indigo-100">
                <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
                {clientId
                  ? `Organization Ready: ${activeClient?.business_name}`
                  : 'Getting Started'}
              </div>
              <h2 className="mt-3 text-2xl font-bold tracking-tight sm:text-3xl">
                Welcome to SME Digital CFO
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-200">
                Set up your company profile and primary bank account to activate real-time cash-flow forecasting, automated reconciliation, and FX treasury intelligence.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => openSetupModal(clientId ? 'account' : 'org')}
                className="inline-flex items-center gap-2 rounded-full bg-[#5B4CE2] px-5 py-2.5 text-xs font-semibold text-white shadow-lg transition hover:bg-[#4F46E5]"
              >
                <Plus className="h-4 w-4" />
                {clientId ? 'Add First Bank Account' : 'Setup Organization & Bank Account'}
              </button>
              <button
                type="button"
                onClick={() => navigate('/fx-studio')}
                className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                Live ECB FX Studio
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {onboardingSteps.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className={`flex flex-col justify-between rounded-2xl border p-5 shadow-card transition ${
                  item.highlight
                    ? 'border-[#5B4CE2]/40 bg-indigo-50/35'
                    : 'border-slate-200 bg-white hover:border-blue-300'
                }`}
              >
                <div>
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-[#5B4CE2]">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-3.5 text-sm font-semibold text-slate-900">{item.step}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                    {item.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={item.onClick}
                  className={`mt-5 inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold transition ${
                    item.highlight
                      ? 'bg-[#5B4CE2] text-white hover:bg-[#4F46E5]'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>{item.cta}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (!cockpit) return null;

  const totalActions =
    (actionMetrics.overdueArCount > 0 ? 1 : 0) +
    (actionMetrics.unmatchedCount > 0 ? 1 : 0) +
    (cockpit.forecast_30d_alert.has_shortfall ? 1 : 0);

  const fxReserveSharePct =
    cockpit.fx_holdings_total_inr > 0
      ? Math.min(
          100,
          (cockpit.fx_holdings_total_inr /
            Math.max(1, cockpit.total_cash_balance_inr + cockpit.fx_holdings_total_inr)) *
            100,
        )
      : 0;

  return (
    <div className="space-y-5">
      {/* Top Action Alert Banner (only shown when real priority actions exist) */}
      {!bannerDismissed && totalActions > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200/80 bg-blue-50/90 px-4 py-2.5 text-xs text-slate-800">
          <div className="flex items-center gap-2.5">
            <Info className="h-4 w-4 shrink-0 text-[#4F46E5]" />
            <span>
              <strong className="font-semibold text-slate-900">
                You have {totalActions} priority action{totalActions === 1 ? '' : 's'} today:
              </strong>{' '}
              {actionMetrics.overdueArCount} overdue receivable(s),{' '}
              {actionMetrics.unmatchedCount} unreconciled bank entries
              {cockpit.forecast_30d_alert.has_shortfall
                ? `, and a projected ${formatINR(cockpit.forecast_30d_alert.projected_gap_inr, { compact: true })} cash dip on ${formatDateShort(cockpit.forecast_30d_alert.shortfall_date)}.`
                : '.'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/ap-ar')}
              className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-[#4F46E5] shadow-sm ring-1 ring-blue-200 hover:bg-blue-50"
            >
              Review Actions
            </button>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              className="rounded-lg p-1 text-slate-400 hover:bg-blue-100 hover:text-slate-600"
              aria-label="Dismiss banner"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {reminderToast && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          <span>{reminderToast}</span>
          <button
            type="button"
            onClick={() => setReminderToast(null)}
            className="text-emerald-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main 12-Col Bento + Right Rail Layout */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Main Analytics Column (9 cols) */}
        <div className="space-y-5 xl:col-span-9">
          {/* Row 1: 4-Col Executive KPI Strip */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <HeroKpiCard
              label="Total Cash (All Accounts)"
              value={formatINR(cockpit.total_cash_balance_inr)}
              icon={Landmark}
              deltaText={`${cockpit.period_30d.net_cashflow_inr >= 0 ? '↑ +' : '↓ '}${formatINR(cockpit.period_30d.net_cashflow_inr, { compact: true })}`}
              deltaTone={cockpit.period_30d.net_cashflow_inr >= 0 ? 'positive' : 'negative'}
              subtext={`OD Headroom ${formatINR(cockpit.available_od_headroom_inr, { compact: true })}`}
            />

            <SiblingKpiCard
              label="Monthly Net Burn (30d)"
              value={formatINR(
                cockpit.net_burn_inr ??
                  Math.max(0, cockpit.period_30d.outflows_inr - cockpit.period_30d.inflows_inr),
              )}
              icon={Flame}
              badgeText={`${cockpit.period_30d.transaction_count} txns`}
              badgeTone="amber"
              subtext={`Outflows ${formatINR(cockpit.period_30d.outflows_inr, { compact: true })} · Inflows ${formatINR(cockpit.period_30d.inflows_inr, { compact: true })}`}
            />

            <SiblingKpiCard
              label="Cash Runway"
              value={runwayDisplay.value}
              unit={runwayDisplay.unit}
              icon={Clock}
              badgeText={runwayDisplay.badgeText}
              badgeTone={runwayDisplay.badgeTone}
              subtext={`${cockpit.accounts.length} linked account${cockpit.accounts.length === 1 ? '' : 's'}`}
            />

            <SiblingKpiCard
              label="30d Forecast / Net Margin"
              value={
                cockpit.forecast_30d_alert.has_shortfall
                  ? `-${formatINR(cockpit.forecast_30d_alert.projected_gap_inr, { compact: true })}`
                  : `${breakdownBars.netMargin.toFixed(1)}%`
              }
              icon={TrendingUp}
              badgeText={
                cockpit.forecast_30d_alert.has_shortfall
                  ? `Gap ${formatDateShort(cockpit.forecast_30d_alert.shortfall_date)}`
                  : `Margin ${breakdownBars.netMargin.toFixed(1)}%`
              }
              badgeTone={cockpit.forecast_30d_alert.has_shortfall ? 'rose' : 'emerald'}
              subtext={`FX Pool ${formatINR(cockpit.fx_holdings_total_inr, { compact: true })}`}
              onClick={() => navigate('/cash-flow')}
            />
          </div>

          {/* Working Capital Efficiency Strip */}
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Working Capital Efficiency
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-6 text-sm tabular-nums">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs text-slate-500">DSO:</span>
                  <span className="font-semibold text-slate-900">
                    {cockpit.dso_days !== undefined ? `${cockpit.dso_days.toFixed(1)}d` : '—'}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs text-slate-500">DPO:</span>
                  <span className="font-semibold text-slate-900">
                    {cockpit.dpo_days !== undefined ? `${cockpit.dpo_days.toFixed(1)}d` : '—'}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs text-slate-500">Cash Conversion Cycle (CCC):</span>
                  <span
                    className={`font-semibold ${
                      (cockpit.ccc_days ?? 0) <= 30 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {cockpit.ccc_days !== undefined ? `${cockpit.ccc_days.toFixed(1)}d` : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Row 2: 3-Col Action Cards */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <ActionKpiCard
              title="Overdue Receivables"
              count={actionMetrics.overdueArCount}
              amount={new Intl.NumberFormat('en-IN', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }).format(actionMetrics.overdueArSum || cockpit.open_receivables_inr)}
              ctaLabel={actionMetrics.overdueArCount > 0 ? 'Send Reminders' : 'View AR'}
              tone={actionMetrics.overdueArCount > 0 ? 'warning' : 'default'}
              sublabel="AR Collections"
              onAction={() => {
                if (actionMetrics.overdueArCount > 0) {
                  setReminderToast(
                    `Queued payment reminder batch for ${actionMetrics.overdueArCount} overdue receivable(s) totaling ${formatINR(actionMetrics.overdueArSum)}.`,
                  );
                } else {
                  navigate('/ap-ar?direction=RECEIVABLE');
                }
              }}
            />

            <ActionKpiCard
              title="Overdue Payables"
              count={actionMetrics.overdueApCount}
              amount={new Intl.NumberFormat('en-IN', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }).format(actionMetrics.overdueApSum || cockpit.open_payables_inr)}
              ctaLabel={actionMetrics.overdueApCount > 0 ? 'Settle Now' : 'View AP'}
              tone={actionMetrics.overdueApCount > 0 ? 'danger' : 'default'}
              sublabel="AP Obligations"
              onAction={() => navigate('/ap-ar?direction=PAYABLE')}
            />

            <ActionKpiCard
              title="Unreconciled Bank Items"
              count={actionMetrics.unmatchedCount}
              amount={new Intl.NumberFormat('en-IN', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }).format(actionMetrics.unmatchedSum)}
              ctaLabel={actionMetrics.unmatchedCount > 0 ? 'Reconcile Now' : 'Open Ledger'}
              tone={actionMetrics.unmatchedCount > 0 ? 'warning' : 'default'}
              sublabel="Bank Ledger"
              onAction={() => navigate('/bank-import?tab=ledger')}
            />
          </div>

          {/* Row 3: Dual-Curve Cash Forecast Area Chart */}
          {forecast && (
            <CashForecastChart
              forecast={forecast}
              horizon={horizon}
              onHorizonChange={setHorizon}
              onSimulateClick={() => navigate('/cash-flow')}
            />
          )}

          {/* Row 4: Revenue vs Expenses (8 cols) + Inflow & Cost Drivers (4 cols) */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            {/* Revenue vs Expenses */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-8">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Revenue vs. Expenses
                  </h2>
                  <p className="text-xs text-slate-500">
                    Trailing {insights?.window_days ?? 90}-day operating performance & surplus margin
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/cash-flow')}
                  className="text-xs font-semibold text-[#4F46E5] hover:underline"
                >
                  Full P&L Insights →
                </button>
              </div>

              {/* 4 Micro KPIs */}
              <div className="mt-4 grid grid-cols-2 gap-3 border-b border-slate-100 pb-4 sm:grid-cols-4">
                <div>
                  <div className="text-xs font-medium text-slate-500">Total Revenue</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {formatINR(breakdownBars.rev, { compact: true })}
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    30d Inflows: {formatINR(cockpit.period_30d.inflows_inr, { compact: true })}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-slate-500">Total Expenses</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {formatINR(breakdownBars.exp, { compact: true })}
                  </div>
                  <div className="text-[11px] text-slate-400 tabular-nums">
                    30d Outflows: {formatINR(cockpit.period_30d.outflows_inr, { compact: true })}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-slate-500">Net Operating Surplus</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {formatINR(breakdownBars.netProfit, { compact: true })}
                  </div>
                  <div
                    className={`text-[11px] font-medium tabular-nums ${
                      breakdownBars.netProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {breakdownBars.hasOperatingData ? 'Operating net' : 'No data yet'}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-slate-500">Operating Margin</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {breakdownBars.netMargin.toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {insights?.window_days ?? 90}-day window
                  </div>
                </div>
              </div>

              {/* Horizontal Stacked Bars or Clean Empty State */}
              {!breakdownBars.hasOperatingData ? (
                <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-7 text-center">
                  <p className="text-xs font-medium text-slate-600">
                    No transaction data yet — import bank statements or record manual entries to visualize revenue and cost breakdowns.
                  </p>
                  <button
                    type="button"
                    onClick={() => navigate('/bank-import')}
                    className="mt-3 rounded-full border border-indigo-200 bg-white px-4 py-1.5 text-xs font-semibold text-[#4F46E5] hover:bg-indigo-50"
                  >
                    Import Bank Statement →
                  </button>
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">Revenue Breakdown</span>
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {formatINR(breakdownBars.rev)}
                      </span>
                    </div>
                    {breakdownBars.hasInflowMix ? (
                      <div className="flex h-8 w-full overflow-hidden rounded-lg text-xs font-semibold text-white tabular-nums">
                        {breakdownBars.domesticShare > 0 && (
                          <div
                            style={{ width: `${breakdownBars.domesticShare}%` }}
                            className="flex items-center justify-center truncate bg-[#5B4CE2] px-2"
                          >
                            Domestic INR ({breakdownBars.domesticShare}%)
                          </div>
                        )}
                        {breakdownBars.fxShare > 0 && (
                          <div
                            style={{ width: `${breakdownBars.fxShare}%` }}
                            className="flex items-center justify-center truncate bg-teal-500 px-2"
                          >
                            Export / FX ({breakdownBars.fxShare}%)
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex h-8 w-full items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-xs text-slate-400">
                        No inflow transactions recorded yet
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700">
                        Expense & Net Surplus Breakdown
                      </span>
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {formatINR(breakdownBars.exp)} Outflow
                      </span>
                    </div>
                    {breakdownBars.exp > 0 || breakdownBars.surplusPct > 0 ? (
                      <div className="flex h-8 w-full overflow-hidden rounded-lg text-xs font-semibold text-white tabular-nums">
                        {breakdownBars.primaryDriverPct > 0 && (
                          <div
                            style={{ width: `${breakdownBars.primaryDriverPct}%` }}
                            className="flex items-center justify-center truncate bg-amber-500 px-2"
                          >
                            {breakdownBars.topDriverLabel}
                          </div>
                        )}
                        {breakdownBars.otherExpensePct > 0 && (
                          <div
                            style={{ width: `${breakdownBars.otherExpensePct}%` }}
                            className="flex items-center justify-center truncate bg-[#2563EB] px-2"
                          >
                            Other OpEx
                          </div>
                        )}
                        {breakdownBars.surplusPct > 2 && (
                          <div
                            style={{ width: `${breakdownBars.surplusPct}%` }}
                            className="bg-striped-surplus flex items-center justify-center truncate px-2 text-slate-900"
                          >
                            Surplus
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex h-8 w-full items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-xs text-slate-400">
                        No outflow transactions recorded yet
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Inflow Breakdown & Primary Cost Drivers (4 cols) */}
            <div className="flex flex-col gap-4 xl:col-span-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
                <h3 className="text-sm font-semibold text-slate-900">Inflow & Bank Mix</h3>
                {cockpit.period_30d.transaction_count === 0 &&
                cockpit.fx_holdings_total_inr === 0 &&
                cockpit.primary_bank_share_pct === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-400">
                    No transaction data yet
                  </p>
                ) : (
                  <div className="mt-3 space-y-3 text-xs">
                    <div>
                      <div className="mb-1 flex justify-between text-slate-600 tabular-nums">
                        <span>Primary Bank Share</span>
                        <span className="font-semibold text-slate-900">
                          {cockpit.primary_bank_share_pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-[#4F46E5]"
                          style={{ width: `${Math.min(100, cockpit.primary_bank_share_pct)}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-slate-600 tabular-nums">
                        <span>Multi-Currency FX Reserves</span>
                        <span className="font-semibold text-slate-900">
                          {formatINR(cockpit.fx_holdings_total_inr, { compact: true })}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${fxReserveSharePct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex-1 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
                <h3 className="text-sm font-semibold text-slate-900">Primary Cost Drivers</h3>
                <div className="mt-3 space-y-2.5">
                  {(insights?.top_cost_drivers || []).slice(0, 3).map((driver) => (
                    <div
                      key={driver.category}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                          <Layers className="h-3.5 w-3.5" />
                        </span>
                        <div className="truncate">
                          <div className="truncate font-medium text-slate-800">
                            {formatCategoryLabel(driver.category)}
                          </div>
                          <div className="text-[11px] text-slate-400 tabular-nums">
                            {driver.share_pct.toFixed(1)}% of spend
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 font-semibold text-slate-900 tabular-nums">
                        {formatINR(driver.amount_inr, { compact: true })}
                      </span>
                    </div>
                  ))}
                  {(insights?.top_cost_drivers || []).length === 0 && (
                    <p className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-400">
                      No transaction data yet
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right-Hand Rail: Reminders & AI Signals (3 cols) */}
        <aside className="space-y-4 xl:col-span-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#5B4CE2]" />
                <h2 className="text-sm font-semibold text-slate-900">Reminders & AI Signals</h2>
              </div>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 tabular-nums">
                {(cockpit.top_recommendations.length || 0) + (insights?.anomalies.length || 0)}
              </span>
            </div>

            <div className="mt-3 space-y-2.5">
              {cockpit.forecast_30d_alert.has_shortfall && (
                <button
                  type="button"
                  onClick={() => navigate('/cash-flow')}
                  className="flex w-full items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-left transition hover:border-rose-300"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                    <AlertCircle className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-rose-900">
                      Cash Gap Alert ({formatDateShort(cockpit.forecast_30d_alert.shortfall_date)})
                    </div>
                    <div className="mt-0.5 text-[11px] text-rose-700 tabular-nums">
                      Projected deficit {formatINR(cockpit.forecast_30d_alert.projected_gap_inr)}
                    </div>
                  </div>
                  <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-rose-400" />
                </button>
              )}

              {cockpit.top_recommendations.map((rec, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() =>
                    navigate(
                      rec.toLowerCase().includes('fx') || rec.toLowerCase().includes('usd')
                        ? '/fx-studio'
                        : '/ap-ar',
                    )
                  }
                  className="flex w-full items-start gap-2.5 rounded-xl border border-slate-200 p-3 text-left transition hover:border-indigo-300 hover:bg-indigo-50/30"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-[#4F46E5]">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium leading-snug text-slate-800">{rec}</div>
                    <div className="mt-1 text-[10px] font-medium text-slate-400">
                      AI CFO Signal • Live
                    </div>
                  </div>
                  <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
                </button>
              ))}

              {(insights?.anomalies || []).slice(0, 2).map((anom) => (
                <button
                  key={anom.id}
                  type="button"
                  onClick={() => navigate('/cash-flow')}
                  className="flex w-full items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/40 p-3 text-left transition hover:border-amber-300"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                    <Activity className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-slate-900">
                      {anom.description}
                    </div>
                    <div className="mt-0.5 text-[11px] text-amber-800 tabular-nums">
                      {formatINR(anom.amount_inr)} • Z-score {anom.z_score.toFixed(2)}
                    </div>
                  </div>
                  <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-amber-400" />
                </button>
              ))}

              <button
                type="button"
                onClick={() => navigate('/invoices')}
                className="flex w-full items-start gap-2.5 rounded-xl border border-slate-200 p-3 text-left transition hover:border-indigo-300"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <Receipt className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-900">
                    Invoice OCR & Reconciliation
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Ingest multi-currency PDFs & match bank UTRs
                  </div>
                </div>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" />
              </button>
            </div>
          </div>

          {/* Connected Accounts Mini Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Connected Accounts ({cockpit.accounts.length})
              </h3>
              <button
                type="button"
                onClick={() => openSetupModal('account')}
                className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#4338CA] hover:bg-indigo-100"
              >
                <Plus className="h-3 w-3" />
                Add
              </button>
            </div>
            <div className="mt-3 space-y-2.5">
              {cockpit.accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-slate-800">{acc.bank_name}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {acc.account_number_masked} • {acc.account_type}
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-bold text-slate-900">{formatINR(acc.balance_inr)}</div>
                    <div className="font-mono text-[10px] text-slate-400">{acc.currency}</div>
                  </div>
                  <button
                    type="button"
                    disabled={deletingAccountId === acc.id}
                    onClick={() => handleDeleteAccount(acc.id, acc.bank_name)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                    title="Delete bank account"
                    aria-label={`Delete ${acc.bank_name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {cockpit.accounts.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3 text-center text-xs text-slate-500">
                  No bank accounts linked yet.
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
