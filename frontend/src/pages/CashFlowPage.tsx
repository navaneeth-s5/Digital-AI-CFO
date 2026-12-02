import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Building,
  CheckCircle2,
  Landmark,
  Layers,
  Send,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { getBusinessInsights } from '../api/cockpit';
import { getCashflowForecast } from '../api/forecast';
import {
  approveReferral,
  createReferral,
  declineReferral,
  getWorkingCapitalGap,
} from '../api/workingCapital';
import { StatusBadge } from '../components/Badge';
import { CashForecastChart } from '../components/CashForecastChart';
import {
  ConsentShieldCard,
  EmptyState,
  ErrorBanner,
  SkeletonCard,
  SkeletonChartCard,
} from '../components/FeedbackStates';
import { useRole } from '../context/RoleContext';
import {
  BusinessInsightsResponse,
  CashflowForecastResponse,
  ForecastPoint,
  RecommendedFacility,
  WorkingCapitalGapResponse,
} from '../types';
import {
  formatCategoryLabel,
  formatDateShort,
  formatINR,
  formatTimestampIST,
} from '../utils/format';

type ScenarioMode = 'STRESS' | 'BASE' | 'OPTIMISTIC';

const FACILITIES: RecommendedFacility[] = [
  'OVERDRAFT_ENHANCEMENT',
  'INVOICE_DISCOUNTING',
  'EXPORT_PACKING_CREDIT',
  'SHORT_TERM_WCTL',
  'FX_HEDGING_LINE',
];

export const CashFlowPage: React.FC = () => {
  const {
    clientId,
    clientsLoading,
    actorId,
    actorRole,
    setViewMode,
    openSetupModal,
    workspaceVersion,
  } = useRole();

  const [horizon, setHorizon] = useState<30 | 180>(30);
  const [scenario, setScenario] = useState<ScenarioMode>('BASE');
  const [accelerateLeverOn, setAccelerateLeverOn] = useState(false);

  const [forecast, setForecast] = useState<CashflowForecastResponse | null>(null);
  const [insights, setInsights] = useState<BusinessInsightsResponse | null>(null);
  const [wcGap, setWcGap] = useState<WorkingCapitalGapResponse | null>(null);

  // Referral creation & approval state
  const [consentChecked, setConsentChecked] = useState(false);
  const [requestedAmount, setRequestedAmount] = useState<string>('');
  const [facilityChoice, setFacilityChoice] = useState<RecommendedFacility>(
    'OVERDRAFT_ENHANCEMENT',
  );
  const [referralActionLoading, setReferralActionLoading] = useState(false);
  const [referralNotice, setReferralNotice] = useState<string | null>(null);
  const [referralError, setReferralError] = useState<unknown>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const loadData = useCallback(async () => {
    if (!clientId) {
      setForecast(null);
      setInsights(null);
      setWcGap(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [fData, iData, wData] = await Promise.all([
        getCashflowForecast(clientId, horizon),
        getBusinessInsights(clientId, 90),
        getWorkingCapitalGap(clientId),
      ]);
      setForecast(fData);
      setInsights(iData);
      setWcGap(wData);
      setFacilityChoice(wData.recommended_facility);
      setRequestedAmount(
        wData.recommended_amount_inr > 0
          ? String(Math.round(wData.recommended_amount_inr))
          : '',
      );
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

  // Apply interactive scenario + collection acceleration lever over forecast points
  const simulatedPoints = useMemo<ForecastPoint[]>(() => {
    if (!forecast) return [];
    const inflowFactor =
      scenario === 'STRESS' ? 0.8 : scenario === 'OPTIMISTIC' ? 1.15 : 1.0;
    const outflowFactor =
      scenario === 'STRESS' ? 1.08 : scenario === 'OPTIMISTIC' ? 0.96 : 1.0;

    const leverTotalBoost =
      accelerateLeverOn && forecast.what_if_levers.length > 0
        ? forecast.what_if_levers[0].impact_on_min_balance_inr
        : 0;

    let runningDelta = 0;
    return forecast.points.map((pt, idx) => {
      const adjInflow = pt.projected_inflow_inr * inflowFactor;
      const adjOutflow = pt.projected_outflow_inr * outflowFactor;
      runningDelta +=
        adjInflow - pt.projected_inflow_inr - (adjOutflow - pt.projected_outflow_inr);

      // Apply collection acceleration ramp over first 10 points
      const rampFraction =
        leverTotalBoost > 0 ? Math.min(1, (idx + 1) / Math.min(10, forecast.points.length)) : 0;
      const leverBoost = leverTotalBoost * rampFraction;

      const nextBalance = pt.projected_balance_inr + runningDelta + leverBoost;
      return {
        ...pt,
        projected_inflow_inr: adjInflow,
        projected_outflow_inr: adjOutflow,
        projected_balance_inr: nextBalance,
        lower_band_inr: pt.lower_band_inr + runningDelta + leverBoost,
        upper_band_inr: pt.upper_band_inr + runningDelta + leverBoost,
        shortfall_flag: nextBalance < 0,
      };
    });
  }, [forecast, scenario, accelerateLeverOn]);

  const simSummary = useMemo(() => {
    if (simulatedPoints.length === 0) return null;
    let minBal = Infinity;
    let minDate = simulatedPoints[0].date;
    for (const p of simulatedPoints) {
      if (p.projected_balance_inr < minBal) {
        minBal = p.projected_balance_inr;
        minDate = p.date;
      }
    }
    return {
      minBalance: minBal,
      minDate,
      hasShortfall: minBal < 0,
      gap: minBal < 0 ? Math.abs(minBal) : 0,
    };
  }, [simulatedPoints]);

  const handleCreateDraftReferral = async () => {
    if (!wcGap) return;
    setReferralActionLoading(true);
    setReferralError(null);
    setReferralNotice(null);
    try {
      const created = await createReferral({
        client_id: clientId,
        recommended_facility: facilityChoice,
        requested_amount_inr: parseFloat(requestedAmount) || wcGap.recommended_amount_inr,
        rationale: wcGap.rationale,
      });
      setReferralNotice(`Draft referral ${created.id} created — pending MSME Owner approval.`);
      await loadData();
    } catch (err) {
      setReferralError(err);
    } finally {
      setReferralActionLoading(false);
    }
  };

  const handleApproveReferral = async (referralId: string) => {
    setReferralActionLoading(true);
    setReferralError(null);
    setReferralNotice(null);
    try {
      const approved = await approveReferral(referralId, {
        approved_by: actorId,
        requested_amount_inr: parseFloat(requestedAmount) || undefined,
        consent_duration_days: 90,
      });
      setReferralNotice(
        `Approved referral ${approved.id} (${approved.status}) and granted ACTIVE Bank RM consent (${approved.consent_id}).`,
      );
      setConsentChecked(false);
      await loadData();
    } catch (err) {
      setReferralError(err);
    } finally {
      setReferralActionLoading(false);
    }
  };

  const handleDeclineReferral = async (referralId: string) => {
    setReferralActionLoading(true);
    setReferralError(null);
    try {
      await declineReferral(referralId, 'Declined by MSME in Cash Flow Studio');
      setReferralNotice(`Referral ${referralId} marked as DECLINED_BY_MSME.`);
      await loadData();
    } catch (err) {
      setReferralError(err);
    } finally {
      setReferralActionLoading(false);
    }
  };

  if (error instanceof ApiError && error.status === 403) {
    return (
      <ConsentShieldCard
        code={error.code}
        message={error.message}
        title="Cash Flow & Working Capital Restricted"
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
        icon={Sliders}
        title="No organization configured yet"
        description="Configure your organization profile and link a bank account to view 30-day & 180-day cash-flow simulations, Z-score anomaly detection, and working-capital gap sizing."
        primaryAction={{
          label: '+ Setup Organization & Bank Account',
          onClick: () => openSetupModal('org'),
        }}
      />
    );
  }

  if ((clientsLoading && !clientId) || (loading && !forecast)) {
    return (
      <div className="space-y-5">
        <SkeletonCard className="h-24" />
        <SkeletonChartCard />
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <SkeletonCard className="h-64 xl:col-span-6" />
          <SkeletonCard className="h-64 xl:col-span-6" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error !== null && <ErrorBanner error={error} onRetry={loadData} />}

      {/* Interactive Scenario Control Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-[#5B4CE2]">
              <Sliders className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Cash-Flow Stress Testing & What-If Simulator
              </h2>
              <p className="text-xs text-slate-500">
                Test collection delays, accelerated receivables, and funding buffer coverage
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-1">
              {(
                [
                  { id: 'STRESS', label: 'Stress (-20% AR)' },
                  { id: 'BASE', label: 'Base Run-Rate' },
                  { id: 'OPTIMISTIC', label: 'Optimistic (+15% AR)' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setScenario(s.id)}
                  className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                    scenario === s.id
                      ? s.id === 'STRESS'
                        ? 'bg-rose-600 text-white shadow-sm'
                        : s.id === 'OPTIMISTIC'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-white text-[#4F46E5] shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {forecast && forecast.what_if_levers.length > 0 && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50/70 px-3.5 py-1.5 text-xs font-semibold text-indigo-900">
                <input
                  type="checkbox"
                  checked={accelerateLeverOn}
                  onChange={(e) => setAccelerateLeverOn(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#5B4CE2]"
                />
                <span>{forecast.what_if_levers[0].label}</span>
              </label>
            )}
          </div>
        </div>

        {simSummary && (
          <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 text-xs sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 px-3.5 py-2 tabular-nums">
              <span className="text-slate-500">Current Liquid Balance: </span>
              <strong className="text-slate-900">
                {formatINR(forecast?.current_balance_inr)}
              </strong>
            </div>
            <div className="rounded-xl bg-slate-50 px-3.5 py-2 tabular-nums">
              <span className="text-slate-500">Simulated Minimum Balance: </span>
              <strong className={simSummary.minBalance < 0 ? 'text-rose-700' : 'text-emerald-700'}>
                {formatINR(simSummary.minBalance)} ({formatDateShort(simSummary.minDate)})
              </strong>
            </div>
            <div className="rounded-xl bg-slate-50 px-3.5 py-2 tabular-nums">
              <span className="text-slate-500">Shortfall Status: </span>
              <strong className={simSummary.hasShortfall ? 'text-rose-700' : 'text-emerald-700'}>
                {simSummary.hasShortfall
                  ? `Deficit ${formatINR(simSummary.gap)}`
                  : 'No Cash Deficit'}
              </strong>
            </div>
          </div>
        )}
      </div>

      {/* Dynamic Shortfall Alert Banner */}
      {simSummary?.hasShortfall && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-xs text-rose-900">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <div className="font-semibold">
                Projected Cash Shortfall Alert — Minimum balance drops to{' '}
                <span className="font-mono">{formatINR(simSummary.minBalance)}</span> on{' '}
                {formatDateShort(simSummary.minDate)}
              </div>
              <div className="mt-0.5 text-rose-800">
                Toggle the Collection Acceleration lever above or request an Overdraft / Invoice Discounting bridge below.
              </div>
            </div>
          </div>
          <StatusBadge tone="rose">Gap: {formatINR(simSummary.gap)}</StatusBadge>
        </div>
      )}

      {/* Main Forecast Chart + Assumptions */}
      {forecast && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="xl:col-span-9">
            <CashForecastChart
              forecast={forecast}
              horizon={horizon}
              onHorizonChange={setHorizon}
              pointsOverride={simulatedPoints}
              scenarioLabel={`${scenario}${accelerateLeverOn ? ' + AR Accelerated' : ''}`}
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-3">
            <h3 className="text-sm font-semibold text-slate-900">Model Assumptions</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Explainable drivers behind the {forecast.horizon_days}-day projection
            </p>
            <ul className="mt-4 space-y-2.5 text-xs text-slate-700">
              {forecast.assumptions.map((a, idx) => (
                <li
                  key={idx}
                  className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 leading-relaxed"
                >
                  {a}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Business Insights & Z-Score Anomalies */}
      {insights && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-7">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Monthly Revenue vs. Expense Trends ({insights.window_days}d)
                </h3>
                <p className="text-xs text-slate-500">
                  Operating Margin:{' '}
                  <strong className="text-emerald-700 tabular-nums">
                    {insights.operating_margin_pct.toFixed(1)}%
                  </strong>{' '}
                  • Revenue {formatINR(insights.revenue_total_inr, { compact: true })} vs Expense{' '}
                  {formatINR(insights.expense_total_inr, { compact: true })}
                </p>
              </div>
            </div>

            <div className="mt-4 h-60 w-full">
              {insights.monthly_trends.length === 0 ? (
                <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-xs text-slate-500">
                  No monthly revenue or expense trends yet — import bank statements or invoices to populate trends.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={insights.monthly_trends}>
                    <CartesianGrid stroke="#F1F5F9" vertical={false} />
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} />
                    <YAxis
                      tickFormatter={(v: number) => formatINR(v, { compact: true })}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      width={62}
                    />
                    <Tooltip
                      formatter={(value: number) => formatINR(value)}
                      contentStyle={{ borderRadius: '12px', borderColor: '#E2E8F0', fontSize: '12px' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="revenue_inr" name="Revenue" fill="#5B4CE2" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="expense_inr" name="Expenses" fill="#F59E0B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-slate-100 pt-3 sm:grid-cols-3">
              {insights.top_cost_drivers.slice(0, 3).map((d) => (
                <div
                  key={d.category}
                  className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-xs"
                >
                  <div className="flex items-center gap-1.5 font-medium text-slate-700">
                    <Layers className="h-3.5 w-3.5 text-slate-400" />
                    <span className="truncate">{formatCategoryLabel(d.category)}</span>
                  </div>
                  <div className="mt-1 font-bold text-slate-900 tabular-nums">
                    {formatINR(d.amount_inr, { compact: true })}{' '}
                    <span className="text-[11px] font-medium text-slate-500">
                      ({d.share_pct.toFixed(1)}%)
                    </span>
                  </div>
                </div>
              ))}
              {insights.top_cost_drivers.length === 0 && (
                <div className="col-span-3 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3 text-center text-xs text-slate-400">
                  No cost drivers recorded yet.
                </div>
              )}
            </div>
          </div>

          {/* Z-Score Spend Anomaly Cards */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-amber-600" />
                <h3 className="text-base font-semibold text-slate-900">
                  Z-Score Spend Anomaly Alerts
                </h3>
              </div>
              <StatusBadge tone={insights.anomalies.length > 0 ? 'amber' : 'emerald'}>
                {insights.anomalies.length} Detected
              </StatusBadge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Statistical outliers exceeding 2.2σ robust MAD baseline over trailing 90 days
            </p>

            <div className="mt-4 space-y-3">
              {insights.anomalies.map((a) => (
                <div
                  key={a.id}
                  className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{a.description}</span>
                    <StatusBadge tone="rose">Z = {a.z_score.toFixed(2)}</StatusBadge>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums">
                    <span className="font-bold text-rose-700">{formatINR(a.amount_inr)}</span>
                    <span className="text-slate-500">
                      Baseline median: {formatINR(a.baseline_median_inr)} • {a.txn_date}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-700">{a.explanation}</p>
                </div>
              ))}
              {insights.anomalies.length === 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
                  No abnormal spend spikes detected across trailing 90 days.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Working-Capital OD Gap Calculator & Customer-Consented Bank Referral Workflow */}
      {wcGap && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left 6 cols: OD Gap Calculator */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-6">
            <div className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-[#5B4CE2]" />
              <h3 className="text-base font-semibold text-slate-900">
                Working-Capital & OD Gap Calculator
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Advisory sizing only — final credit underwriting & sanction remain solely with your Bank
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 tabular-nums">
                <div className="text-slate-500">Peak 30d Deficit</div>
                <div className="mt-1 text-lg font-bold text-rose-700">
                  {formatINR(wcGap.gap_30d_inr)}
                </div>
                <div className="text-[11px] text-slate-400">
                  {wcGap.gap_30d_date ? `Peak: ${formatDateShort(wcGap.gap_30d_date)}` : 'No 30d gap'}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 tabular-nums">
                <div className="text-slate-500">Recommended Facility + 20% Buffer</div>
                <div className="mt-1 text-lg font-bold text-[#4F46E5]">
                  {formatINR(wcGap.recommended_amount_inr)}
                </div>
                <div className="text-[11px] font-medium text-slate-600">
                  {formatCategoryLabel(wcGap.recommended_facility)}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 tabular-nums">
                <div className="text-slate-500">Eligible AR Collateral</div>
                <div className="mt-1 text-base font-bold text-slate-900">
                  {formatINR(wcGap.eligible_receivables_collateral_inr)}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 tabular-nums">
                <div className="text-slate-500">Est. Carrying Cost (~10.5% p.a.)</div>
                <div className="mt-1 text-base font-bold text-slate-900">
                  {formatINR(wcGap.estimated_monthly_carrying_cost_inr)} / mo
                </div>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 text-xs text-slate-700">
              <strong className="text-slate-900">Advisor Rationale: </strong>
              {wcGap.rationale}
            </div>
          </div>

          {/* Right 6 cols: Customer-Consented Bank Referral Approval */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building className="h-4 w-4 text-[#2563EB]" />
                <h3 className="text-base font-semibold text-slate-900">
                  Customer-Consented Bank RM Referral
                </h3>
              </div>
              <StatusBadge tone={actorRole === 'MSME_OWNER' ? 'emerald' : 'amber'}>
                <ShieldCheck className="h-3 w-3" />
                {actorRole === 'MSME_OWNER' ? 'Owner Approval Ready' : `Role: ${actorRole} (Owner Only)`}
              </StatusBadge>
            </div>

            {referralNotice && (
              <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                {referralNotice}
              </div>
            )}
            {referralError !== null && <ErrorBanner error={referralError} className="mt-3" />}

            {/* Minimized Payload Preview */}
            <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="font-semibold text-slate-800">
                Minimized Data Payload Preview (Shared Only Upon Consent)
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <StatusBadge tone="indigo">30d Cash Projection</StatusBadge>
                <StatusBadge tone="indigo">Verified AR Ageing</StatusBadge>
                <StatusBadge tone="indigo">Facility Sizing</StatusBadge>
                <StatusBadge tone="slate">Raw Ledger Excluded</StatusBadge>
              </div>
            </div>

            {/* Facility & Amount Controls */}
            <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Facility Type</span>
                <select
                  value={facilityChoice}
                  onChange={(e) => setFacilityChoice(e.target.value as RecommendedFacility)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  {FACILITIES.map((f) => (
                    <option key={f} value={f}>
                      {formatCategoryLabel(f)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-medium text-slate-700">Requested Amount (INR)</span>
                <input
                  type="number"
                  min="10000"
                  step="25000"
                  value={requestedAmount}
                  onChange={(e) => setRequestedAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono font-bold tabular-nums"
                />
              </label>
            </div>

            <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 rounded accent-[#5B4CE2]"
              />
              <span>
                I explicitly consent to share this summarized working-capital brief with my Bank Relationship Manager for facility evaluation.
              </span>
            </label>

            {/* Active / Draft Referrals Queue */}
            <div className="mt-4 space-y-2.5">
              {wcGap.referrals.map((ref) => (
                <div
                  key={ref.id}
                  className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-semibold text-slate-900">{ref.id}</span>
                      <span className="ml-2 text-slate-600">
                        {formatCategoryLabel(ref.recommended_facility)} •{' '}
                        <strong className="tabular-nums">
                          {formatINR(ref.requested_amount_inr)}
                        </strong>
                      </span>
                    </div>
                    <StatusBadge
                      tone={
                        ref.status === 'SENT_TO_RM' || ref.status === 'BANK_SANCTIONED'
                          ? 'emerald'
                          : ref.status === 'RM_IN_PROGRESS'
                            ? 'indigo'
                            : ref.status === 'DECLINED_BY_MSME'
                              ? 'rose'
                              : 'amber'
                      }
                    >
                      {ref.status}
                    </StatusBadge>
                  </div>

                  {ref.rm_notes && (
                    <div className="mt-1.5 text-[11px] text-slate-500">
                      RM Note: {ref.rm_notes}
                    </div>
                  )}

                  {ref.status === 'DRAFT_SUGGESTION' && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!consentChecked || referralActionLoading}
                        onClick={() => handleApproveReferral(ref.id)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Approve & Send Consented Brief to Bank RM
                      </button>
                      <button
                        type="button"
                        disabled={referralActionLoading}
                        onClick={() => handleDeclineReferral(ref.id)}
                        className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Decline
                      </button>
                    </div>
                  )}

                  {ref.msme_approved_at && (
                    <div className="mt-1.5 font-mono text-[10px] text-slate-400">
                      Approved by {ref.msme_approved_by} at {formatTimestampIST(ref.msme_approved_at)}
                    </div>
                  )}
                </div>
              ))}

              <button
                type="button"
                disabled={referralActionLoading}
                onClick={handleCreateDraftReferral}
                className="w-full rounded-full border border-indigo-200 bg-indigo-50 py-2 text-xs font-semibold text-[#4338CA] hover:bg-indigo-100 disabled:opacity-50"
              >
                + Generate New Draft Working-Capital Referral
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
