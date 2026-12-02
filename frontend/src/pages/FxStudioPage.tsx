import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Star,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { ApiError } from '../api/client';
import {
  deleteFxHolding,
  getFxOverview,
  getFxPrediction,
  refreshFxRates,
  upsertFxHoldings,
} from '../api/fx';
import { CurrencyChip, StatusBadge } from '../components/Badge';
import {
  ConsentShieldCard,
  ErrorBanner,
  SkeletonCard,
  SkeletonChartCard,
} from '../components/FeedbackStates';
import { useRole } from '../context/RoleContext';
import {
  FxHoldingUpsertItem,
  FxIntent,
  FxOverviewResponse,
  FxPredictionResponse,
  SupportedCurrency,
} from '../types';
import {
  CURRENCY_NAMES,
  FOREIGN_CURRENCIES,
  SUPPORTED_CURRENCIES,
  formatCurrency,
  formatDateShort,
  formatINR,
  formatRate,
} from '../utils/format';

const DONUT_COLORS = [
  '#4F46E5',
  '#2563EB',
  '#10B981',
  '#F59E0B',
  '#06B6D4',
  '#8B5CF6',
  '#F43F5E',
];

const EXTRA_CROSS_PAIRS = ['USDINR', 'EURINR', 'GBPINR', 'SGDINR', 'HKDINR', 'THBINR', 'PHPINR', 'EURUSD'];

interface ChartSeriesPoint {
  date: string;
  histRate: number | null;
  predRate: number | null;
  bandBase: number | null;
  bandHeight: number | null;
  lowerBand: number | null;
  upperBand: number | null;
  isOptimal?: boolean;
}

export const FxStudioPage: React.FC = () => {
  const {
    clientId,
    actorRole,
    setViewMode,
    openSetupModal,
    workspaceVersion,
  } = useRole();
  const navigate = useNavigate();
  const readOnly = actorRole === 'AUDITOR';
  const effectiveClientId = clientId || '__market_preview__';

  const [baseCurrency, setBaseCurrency] = useState<SupportedCurrency>('INR');
  const [overview, setOverview] = useState<FxOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [syncingRates, setSyncingRates] = useState(false);

  // Editable holdings draft map by holding ID / currency + Add Holding inline form
  const [heldDrafts, setHeldDrafts] = useState<Record<string, string>>({});
  const [savingHoldings, setSavingHoldings] = useState(false);
  const [deletingHoldingId, setDeletingHoldingId] = useState<string | null>(null);
  const [holdingsToast, setHoldingsToast] = useState<string | null>(null);

  const [showAddHoldingForm, setShowAddHoldingForm] = useState(false);
  const [newCurrency, setNewCurrency] = useState<SupportedCurrency>('USD');
  const [newHeldAmount, setNewHeldAmount] = useState<string>('');
  const [newAvgCostRate, setNewAvgCostRate] = useState<string>('');
  const [newTargetRate, setNewTargetRate] = useState<string>('');
  const [newNotes, setNewNotes] = useState<string>('');

  // Active prediction parameters
  const [selectedPair, setSelectedPair] = useState<string>('USDINR');
  const [simAmount, setSimAmount] = useState<number>(25000);
  const [intent, setIntent] = useState<FxIntent>('SELL_FX');
  const [horizonDays, setHorizonDays] = useState<number>(14);
  const [prediction, setPrediction] = useState<FxPredictionResponse | null>(null);
  const [loadingPrediction, setLoadingPrediction] = useState(true);
  const [planStagedMsg, setPlanStagedMsg] = useState<string | null>(null);

  const [error, setError] = useState<unknown>(null);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    setError(null);
    try {
      const data = await getFxOverview(effectiveClientId, baseCurrency);
      setOverview(data);
      const nextDrafts: Record<string, string> = {};
      data.holdings.forEach((h) => {
        nextDrafts[h.id] = String(h.held_amount);
      });
      setHeldDrafts(nextDrafts);
    } catch (err) {
      setError(err);
    } finally {
      setLoadingOverview(false);
    }
  }, [effectiveClientId, baseCurrency, workspaceVersion]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const loadPrediction = useCallback(async () => {
    setLoadingPrediction(true);
    try {
      const safeAmount = Math.max(100, simAmount || 10000);
      const pred = await getFxPrediction({
        pair: selectedPair,
        amount: safeAmount,
        horizon: horizonDays,
        intent,
        clientId: effectiveClientId,
      });
      setPrediction(pred);
    } catch (err) {
      setError(err);
    } finally {
      setLoadingPrediction(false);
    }
  }, [selectedPair, simAmount, horizonDays, intent, effectiveClientId]);

  useEffect(() => {
    loadPrediction();
  }, [loadPrediction]);

  const handleRefreshRates = async () => {
    setSyncingRates(true);
    setError(null);
    try {
      await refreshFxRates(baseCurrency);
      await loadOverview();
      await loadPrediction();
    } catch (err) {
      setError(err);
    } finally {
      setSyncingRates(false);
    }
  };

  const handleSelectPair = (pair: string, currency?: SupportedCurrency) => {
    setSelectedPair(pair);
    if (currency && overview) {
      const holding = overview.holdings.find((h) => h.currency === currency);
      if (holding && holding.held_amount > 0) {
        setSimAmount(holding.held_amount);
      } else if (holding && holding.open_receivables_amount > 0) {
        setSimAmount(holding.open_receivables_amount);
      }
    }
  };

  const walletRows = useMemo(() => {
    if (!overview) return [];
    return overview.holdings.map((h) => {
      const draftVal = Math.max(0, parseFloat(heldDrafts[h.id] ?? String(h.held_amount)) || 0);
      const spotToBase = h.spot_rate_to_base || 1;
      const netExp = draftVal + h.open_receivables_amount - h.open_payables_amount;
      const baseValue = draftVal * spotToBase;
      const isModified = Math.abs(draftVal - h.held_amount) > 0.001;
      const isAutoPool = h.id.startsWith('fxh_auto_');

      return {
        holding: h,
        currency: h.currency,
        draftAmount: draftVal,
        openReceivables: h.open_receivables_amount,
        openPayables: h.open_payables_amount,
        netExposure: netExp,
        spotRate: spotToBase,
        baseValue,
        unrealizedPnl: h.unrealized_pnl_base,
        isModified,
        isAutoPool,
      };
    });
  }, [overview, heldDrafts]);

  const hasDirtyHoldings = walletRows.some((r) => r.isModified);

  const handleSaveHoldings = async () => {
    if (!clientId) return;
    setSavingHoldings(true);
    setHoldingsToast(null);
    setError(null);
    try {
      const items: FxHoldingUpsertItem[] = walletRows
        .filter((r) => !r.isAutoPool || r.isModified)
        .map((r) => ({
          currency: r.currency,
          held_amount: Math.max(0, r.draftAmount),
          holding_type: r.isAutoPool ? 'EEFC_OR_TREASURY' : r.holding.holding_type,
          avg_cost_rate_inr: r.holding.avg_cost_rate_inr ?? null,
          target_conversion_rate: r.holding.target_conversion_rate ?? null,
          notes: r.holding.notes ?? 'Updated in FX Studio Wallet',
        }));

      if (items.length === 0) return;
      const res = await upsertFxHoldings({ client_id: clientId, items });
      setHoldingsToast(
        `Saved FX wallet (${formatCurrency(res.total_held_value_base, baseCurrency)} held) • Audit ${res.audit_log_id}`,
      );
      await loadOverview();
      await loadPrediction();
    } catch (err) {
      setError(err);
    } finally {
      setSavingHoldings(false);
    }
  };

  const handleAddHolding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId) {
      openSetupModal('org');
      return;
    }
    const amt = parseFloat(newHeldAmount);
    if (Number.isNaN(amt) || amt < 0) {
      setError(new Error('Please enter a valid non-negative FX holding amount.'));
      return;
    }

    const avgCost = parseFloat(newAvgCostRate);
    const targetRate = parseFloat(newTargetRate);

    setSavingHoldings(true);
    setHoldingsToast(null);
    setError(null);
    try {
      const res = await upsertFxHoldings({
        client_id: clientId,
        items: [
          {
            currency: newCurrency,
            held_amount: amt,
            holding_type: 'EEFC_OR_TREASURY',
            avg_cost_rate_inr: !Number.isNaN(avgCost) && avgCost > 0 ? avgCost : null,
            target_conversion_rate: !Number.isNaN(targetRate) && targetRate > 0 ? targetRate : null,
            notes: newNotes.trim() || null,
          },
        ],
      });
      setHoldingsToast(
        `Added ${formatCurrency(amt, newCurrency)} holding • Total Held ${formatCurrency(res.total_held_value_base, baseCurrency)}`,
      );
      setNewHeldAmount('');
      setNewAvgCostRate('');
      setNewTargetRate('');
      setNewNotes('');
      setShowAddHoldingForm(false);
      await loadOverview();
      await loadPrediction();
    } catch (err) {
      setError(err);
    } finally {
      setSavingHoldings(false);
    }
  };

  const handleDeleteHolding = async (holdingId: string, currency: SupportedCurrency) => {
    if (!clientId) return;
    setDeletingHoldingId(holdingId);
    setHoldingsToast(null);
    setError(null);
    try {
      await deleteFxHolding(holdingId, clientId);
      setHoldingsToast(`Removed ${currency} FX holding from wallet.`);
      await loadOverview();
      await loadPrediction();
    } catch (err) {
      setError(err);
    } finally {
      setDeletingHoldingId(null);
    }
  };

  // Exposure Donut data
  const donutData = useMemo(() => {
    return walletRows
      .filter((r) => r.baseValue > 0 || r.netExposure > 0)
      .map((r) => ({
        name: r.currency,
        value: Math.max(0, r.netExposure * r.spotRate),
      }))
      .filter((d) => d.value > 0);
  }, [walletRows]);

  const totalDonutExposure = useMemo(
    () => donutData.reduce((acc, d) => acc + d.value, 0),
    [donutData],
  );

  // Merge 7-14d history + 14d forecast trajectory for Recharts fan chart
  const combinedChartData = useMemo<ChartSeriesPoint[]>(() => {
    if (!prediction) return [];
    const recentHist = prediction.historical_series.slice(-10);
    const points: ChartSeriesPoint[] = recentHist.map((h, idx) => {
      const isLastHist = idx === recentHist.length - 1;
      return {
        date: h.date,
        histRate: h.rate,
        predRate: isLastHist ? h.rate : null,
        bandBase: isLastHist ? h.rate : null,
        bandHeight: isLastHist ? 0 : null,
        lowerBand: isLastHist ? h.rate : null,
        upperBand: isLastHist ? h.rate : null,
      };
    });

    prediction.trajectory.forEach((pt) => {
      points.push({
        date: pt.date,
        histRate: null,
        predRate: pt.predicted_rate,
        bandBase: pt.lower_band,
        bandHeight: Math.max(0, pt.upper_band - pt.lower_band),
        lowerBand: pt.lower_band,
        upperBand: pt.upper_band,
        isOptimal: pt.date === prediction.best_day_recommendation.best_date,
      });
    });
    return points;
  }, [prediction]);

  const yDomain = useMemo<[number, number]>(() => {
    if (combinedChartData.length === 0) return [0, 100];
    let min = Infinity;
    let max = -Infinity;
    for (const p of combinedChartData) {
      if (p.histRate !== null) {
        min = Math.min(min, p.histRate);
        max = Math.max(max, p.histRate);
      }
      if (p.lowerBand !== null) min = Math.min(min, p.lowerBand);
      if (p.upperBand !== null) max = Math.max(max, p.upperBand);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 100];
    const pad = Math.max(0.01, (max - min) * 0.15);
    return [Number((min - pad).toFixed(4)), Number((max + pad).toFixed(4))];
  }, [combinedChartData]);

  // Tranche simulator numbers
  const simulatorCards = useMemo(() => {
    if (!prediction) return null;
    const todayTotal = prediction.today_converted_amount;
    const optGain = prediction.best_day_recommendation.expected_gain_amount;
    const optTotal = todayTotal + optGain;
    const splitTotal = todayTotal + optGain * 0.5;
    const activeAction = prediction.best_day_recommendation.action;
    return {
      todayTotal,
      optTotal,
      optGain,
      splitTotal,
      splitGain: optGain * 0.5,
      activeAction,
    };
  }, [prediction]);

  if (error instanceof ApiError && error.status === 403) {
    return (
      <ConsentShieldCard
        code={error.code}
        message={error.message}
        title="FX & Currency Prediction Studio Restricted"
        primaryCtaLabel="Switch to MSME Digital CFO"
        onPrimaryCta={() => setViewMode('msme')}
        secondaryCtaLabel="Open RM Portfolio 360"
        onSecondaryCta={() => setViewMode('rm')}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Studio Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-card">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Multi-Currency Treasury & FX Prediction Studio
            </h2>
            {overview && (
              <StatusBadge
                tone={
                  overview.data_source === 'FRANKFURTER_ECB'
                    ? 'emerald'
                    : overview.data_source === 'DERIVED_CROSS'
                      ? 'indigo'
                      : 'amber'
                }
              >
                {overview.data_source} • {overview.as_of_date}
              </StatusBadge>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Invoice-linked FX holdings, 60-day percentiles, T+1 Ridge ML predictions & IST liquidity session optimization
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5">
            <span className="font-medium text-slate-500">Base CCY:</span>
            <select
              value={baseCurrency}
              onChange={(e) => setBaseCurrency(e.target.value as SupportedCurrency)}
              className="bg-transparent font-mono font-semibold text-slate-900 focus:outline-none"
            >
              {SUPPORTED_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            disabled={syncingRates}
            onClick={handleRefreshRates}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingRates ? 'animate-spin' : ''}`} />
            {syncingRates ? 'Syncing ECB...' : 'Sync Live ECB Rates'}
          </button>
        </div>
      </div>

      {error !== null && <ErrorBanner error={error} onRetry={loadOverview} />}

      {holdingsToast && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {holdingsToast}
          </span>
          <button
            type="button"
            onClick={() => setHoldingsToast(null)}
            className="text-emerald-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ROW 1: Multi-Currency Holdings Wallet (8 cols) + Total Exposure Donut (4 cols) */}
      {loadingOverview && !overview ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <SkeletonCard className="h-64 xl:col-span-8" />
          <SkeletonCard className="h-64 xl:col-span-4" />
        </div>
      ) : (
        overview && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Holdings Wallet Grid */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-8">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      My FX Holdings Wallet & Open Invoice Exposure
                    </h3>
                    <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800 tabular-nums">
                      Held: {formatCurrency(overview.total_held_value_base, baseCurrency, { decimals: 0 })}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Manage your foreign-currency EEFC/treasury reserves and invoice-linked exposures
                  </p>
                </div>

                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-2">
                    {clientId ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowAddHoldingForm((v) => !v)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-[#4338CA] hover:bg-indigo-100"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          {showAddHoldingForm ? 'Close Form' : 'Add FX Holding'}
                        </button>
                        {walletRows.length > 0 && (
                          <button
                            type="button"
                            disabled={savingHoldings || !hasDirtyHoldings}
                            onClick={handleSaveHoldings}
                            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                              hasDirtyHoldings
                                ? 'bg-[#5B4CE2] text-white hover:bg-[#4F46E5]'
                                : 'border border-slate-200 bg-slate-100 text-slate-400'
                            }`}
                          >
                            <Save className="h-3.5 w-3.5" />
                            {savingHoldings ? 'Saving...' : 'Save Changes'}
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openSetupModal('org')}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#4F46E5]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Setup Organization to Save Holdings
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Inline + Add FX Holding Form */}
              {!readOnly && clientId && showAddHoldingForm && (
                <form
                  onSubmit={handleAddHolding}
                  className="mb-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 text-xs"
                >
                  <div className="mb-3 font-semibold text-slate-900">
                    Add / Update FX Holding in Wallet
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Currency *</span>
                      <select
                        value={newCurrency}
                        onChange={(e) => setNewCurrency(e.target.value as SupportedCurrency)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs font-semibold text-slate-900"
                      >
                        {FOREIGN_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c} — {CURRENCY_NAMES[c]}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Held Amount *</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        value={newHeldAmount}
                        onChange={(e) => setNewHeldAmount(e.target.value)}
                        placeholder="e.g., 15000"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Avg Cost Rate (INR)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.0001"
                        value={newAvgCostRate}
                        onChange={(e) => setNewAvgCostRate(e.target.value)}
                        placeholder="Optional"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Target Rate</span>
                      <input
                        type="number"
                        min="0"
                        step="0.0001"
                        value={newTargetRate}
                        onChange={(e) => setNewTargetRate(e.target.value)}
                        placeholder="Optional"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Notes</span>
                      <input
                        type="text"
                        value={newNotes}
                        onChange={(e) => setNewNotes(e.target.value)}
                        placeholder="EEFC / reserve note"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                      />
                    </label>
                  </div>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddHoldingForm(false)}
                      className="rounded-full border border-slate-200 bg-white px-4 py-1.5 font-semibold text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingHoldings}
                      className="rounded-full bg-[#5B4CE2] px-4 py-1.5 font-semibold text-white hover:bg-[#4F46E5] disabled:opacity-50"
                    >
                      {savingHoldings ? 'Saving...' : 'Save FX Holding'}
                    </button>
                  </div>
                </form>
              )}

              {walletRows.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-9 text-center">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-[#5B4CE2]">
                    <Wallet className="h-5 w-5" />
                  </div>
                  <div className="mt-3 text-sm font-semibold text-slate-900">
                    {formatCurrency(0, baseCurrency, { decimals: 0 })} Held FX Exposure
                  </div>
                  <p className="mt-1 max-w-md text-xs text-slate-500">
                    No foreign currency holdings or open multi-currency invoices recorded yet. Live ECB spot rates, T+1 predictions, and IST session spreads below remain fully active.
                  </p>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        clientId ? setShowAddHoldingForm(true) : openSetupModal('org')
                      }
                      className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {clientId ? '+ Add FX Holding' : 'Setup Organization First'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {walletRows.map((row) => (
                    <div
                      key={row.holding.id}
                      className={`rounded-2xl border p-3.5 transition ${
                        selectedPair.startsWith(row.currency)
                          ? 'border-[#5B4CE2] bg-indigo-50/25'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleSelectPair(`${row.currency}${baseCurrency}`, row.currency)}
                          className="flex min-w-0 items-center gap-1.5 text-left"
                        >
                          <CurrencyChip currency={row.currency} />
                          <span className="truncate text-[11px] font-medium text-slate-500">
                            {CURRENCY_NAMES[row.currency]}
                          </span>
                        </button>
                        <div className="flex items-center gap-1">
                          {(row.openReceivables > 0 || row.openPayables > 0) && (
                            <button
                              type="button"
                              onClick={() => navigate('/invoices')}
                              className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                              title="View auto-linked open FX invoices"
                            >
                              Linked Inv
                            </button>
                          )}
                          {!readOnly && clientId && !row.isAutoPool && (
                            <button
                              type="button"
                              disabled={deletingHoldingId === row.holding.id}
                              onClick={() => handleDeleteHolding(row.holding.id, row.currency)}
                              className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"
                              title={`Delete ${row.currency} holding`}
                              aria-label={`Delete ${row.currency} holding`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="mt-2.5 flex items-center gap-1.5">
                        <input
                          type="number"
                          min="0"
                          step="100"
                          disabled={readOnly || !clientId}
                          aria-label={`${row.currency} held balance`}
                          value={heldDrafts[row.holding.id] ?? String(row.holding.held_amount)}
                          onChange={(e) =>
                            setHeldDrafts((prev) => ({
                              ...prev,
                              [row.holding.id]: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-base font-bold text-slate-900 tabular-nums focus:border-[#5B4CE2] focus:bg-white focus:outline-none"
                        />
                        {row.isModified && (
                          <button
                            type="button"
                            onClick={() =>
                              setHeldDrafts((prev) => ({
                                ...prev,
                                [row.holding.id]: String(row.holding.held_amount),
                              }))
                            }
                            className="text-[10px] font-semibold text-amber-700 hover:underline"
                          >
                            Reset
                          </button>
                        )}
                      </div>

                      <div className="mt-2.5 space-y-1 border-t border-slate-100 pt-2 text-[11px] tabular-nums">
                        <div className="flex justify-between text-slate-600">
                          <span>Base Value ({baseCurrency}):</span>
                          <span className="font-semibold text-slate-900">
                            {formatCurrency(row.baseValue, baseCurrency, { decimals: 0 })}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-500">
                          <span>Open AR / AP:</span>
                          <span className="font-mono">
                            +{row.openReceivables.toLocaleString('en-US')} / -
                            {row.openPayables.toLocaleString('en-US')}
                          </span>
                        </div>
                        {row.holding.avg_cost_rate_inr !== null && (
                          <div className="flex justify-between text-slate-500">
                            <span>Avg Cost / Target:</span>
                            <span className="font-mono">
                              {formatRate(row.holding.avg_cost_rate_inr, 2)}
                              {row.holding.target_conversion_rate !== null
                                ? ` → ${formatRate(row.holding.target_conversion_rate, 2)}`
                                : ''}
                            </span>
                          </div>
                        )}
                        {row.unrealizedPnl !== null && (
                          <div className="flex justify-between">
                            <span className="text-slate-500">Unrealized P&L:</span>
                            <span
                              className={`font-semibold ${
                                row.unrealizedPnl >= 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {formatCurrency(row.unrealizedPnl, baseCurrency, {
                                decimals: 0,
                                showSign: true,
                              })}
                            </span>
                          </div>
                        )}
                        {row.holding.notes && (
                          <div className="truncate text-[10px] text-slate-400">
                            {row.holding.notes}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Total Exposure Donut */}
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Net FX Exposure Distribution
                </h3>
                <p className="text-xs text-slate-500">
                  Held treasury balances + open receivables − payables
                </p>
              </div>

              <div className="relative my-2 h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData.length > 0 ? donutData : [{ name: 'Empty', value: 1 }]}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius="64%"
                      outerRadius="90%"
                      paddingAngle={donutData.length > 0 ? 2 : 0}
                      cornerRadius={4}
                    >
                      {(donutData.length > 0 ? donutData : [{ name: 'Empty', value: 1 }]).map(
                        (entry, idx) => (
                          <Cell
                            key={entry.name}
                            fill={
                              donutData.length > 0
                                ? DONUT_COLORS[idx % DONUT_COLORS.length]
                                : '#E2E8F0'
                            }
                          />
                        ),
                      )}
                    </Pie>
                    {donutData.length > 0 && (
                      <Tooltip
                        formatter={(val: number) =>
                          formatCurrency(val, baseCurrency, { decimals: 0 })
                        }
                      />
                    )}
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <div className="text-[11px] font-medium text-slate-400">Net Exposure</div>
                  <div className="text-lg font-bold text-slate-900 tabular-nums">
                    {baseCurrency === 'INR'
                      ? formatINR(totalDonutExposure || overview.total_net_exposure_base, {
                          compact: true,
                        })
                      : formatCurrency(totalDonutExposure || overview.total_net_exposure_base, baseCurrency, {
                          decimals: 0,
                        })}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 text-xs tabular-nums">
                {donutData.length === 0 ? (
                  <div className="col-span-2 text-center text-[11px] text-slate-400">
                    No active FX balances or invoice exposures yet
                  </div>
                ) : (
                  donutData.slice(0, 6).map((item, idx) => {
                    const pct =
                      totalDonutExposure > 0 ? (item.value / totalDonutExposure) * 100 : 0;
                    return (
                      <div key={item.name} className="flex items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1.5 font-mono font-semibold text-slate-700">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                          />
                          {item.name}
                        </span>
                        <span className="text-slate-500">{pct.toFixed(1)}%</span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )
      )}

      {/* ROW 2: Live Spot Rates Strip with 60-Day Percentile Gauge */}
      {overview && (
        <div>
          <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
            <span className="font-semibold uppercase tracking-wider text-slate-600">
              Live Spot Rates vs {baseCurrency} (Click any pair to simulate)
            </span>
            <span>60-Day Historical Percentile Gauge</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            {overview.rates.map((r) => {
              const isSelected = selectedPair === r.pair;
              const is24Up = r.delta_24h_pct >= 0;
              const is7dUp = r.delta_7d_pct >= 0;
              return (
                <button
                  key={r.pair}
                  type="button"
                  onClick={() => handleSelectPair(r.pair, r.currency)}
                  className={`rounded-2xl border p-3.5 text-left transition ${
                    isSelected
                      ? 'border-[#5B4CE2] bg-indigo-50/40 ring-2 ring-[#5B4CE2]/20'
                      : 'border-slate-200 bg-white hover:border-blue-300 hover:shadow-card-hover'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-slate-900">{r.pair}</span>
                    <span
                      className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                        is24Up
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {is24Up ? '+' : ''}
                      {r.delta_24h_pct.toFixed(2)}%
                    </span>
                  </div>

                  <div className="mt-2 font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {formatRate(r.spot_rate, r.spot_rate < 10 ? 4 : 4)}
                  </div>

                  <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                    <span>
                      7d:{' '}
                      <span className={is7dUp ? 'text-emerald-700' : 'text-rose-700'}>
                        {is7dUp ? '+' : ''}
                        {r.delta_7d_pct.toFixed(2)}%
                      </span>
                    </span>
                    <span>{r.percentile_60d.toFixed(0)}th pct</span>
                  </div>

                  {/* 60-Day Percentile Track */}
                  <div className="relative mt-2 h-1.5 w-full rounded-full bg-gradient-to-r from-rose-200 via-slate-200 to-emerald-300">
                    <span
                      style={{ left: `${Math.min(96, Math.max(4, r.percentile_60d))}%` }}
                      className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#081B4B] shadow"
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Simulator Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-card">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="space-y-1">
            <span className="block text-[11px] font-semibold text-slate-500">Currency Pair</span>
            <select
              value={selectedPair}
              onChange={(e) => setSelectedPair(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono font-bold text-slate-900"
            >
              {EXTRA_CROSS_PAIRS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[11px] font-semibold text-slate-500">
              Amount ({selectedPair.slice(0, 3)})
            </span>
            <input
              type="number"
              min="100"
              step="500"
              value={simAmount}
              onChange={(e) => setSimAmount(Math.max(100, parseFloat(e.target.value) || 0))}
              className="w-36 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono font-bold text-slate-900 tabular-nums"
            />
          </label>

          <div className="space-y-1">
            <span className="block text-[11px] font-semibold text-slate-500">Intent</span>
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setIntent('SELL_FX')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  intent === 'SELL_FX' ? 'bg-white text-[#4F46E5] shadow-sm' : 'text-slate-600'
                }`}
              >
                Sell FX → {selectedPair.slice(3)}
              </button>
              <button
                type="button"
                onClick={() => setIntent('BUY_FX')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  intent === 'BUY_FX' ? 'bg-white text-[#4F46E5] shadow-sm' : 'text-slate-600'
                }`}
              >
                Buy FX
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <span className="block text-[11px] font-semibold text-slate-500">Horizon</span>
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5">
              {[7, 14, 30].map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizonDays(h)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold ${
                    horizonDays === h ? 'bg-white text-[#4F46E5] shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {h}d
                </button>
              ))}
            </div>
          </div>
        </div>

        {prediction && (
          <div className="text-right text-xs">
            <div className="text-slate-400">Model Engine</div>
            <div className="font-mono font-semibold text-slate-800">
              {prediction.model_metadata.algorithm} ({prediction.model_metadata.model_version})
            </div>
          </div>
        )}
      </div>

      {/* ROW 3: T+1 Next-Day Deep Navy Hero Card (4 cols) + 14-Day Forecast Chart (8 cols) */}
      {loadingPrediction && !prediction ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          <SkeletonCard className="h-80 xl:col-span-4" />
          <SkeletonChartCard heightClass="h-80" />
        </div>
      ) : (
        prediction && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Deep Navy Hero T+1 Prediction Card */}
            <div className="flex flex-col justify-between rounded-2xl bg-gradient-to-br from-[#0F172A] to-[#1E3A8A] p-5 text-white shadow-card xl:col-span-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    T+1 Forecast • {prediction.pair} ({prediction.next_day_prediction.date})
                  </span>
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-200 tabular-nums">
                    {prediction.next_day_prediction.model_confidence_pct.toFixed(1)}% Conf
                  </span>
                </div>

                <div className="mt-3 flex items-baseline gap-3">
                  <span className="font-mono text-[32px] font-bold leading-tight tracking-tight tabular-nums">
                    {formatRate(prediction.next_day_prediction.predicted_rate)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                      prediction.next_day_prediction.direction === 'UP'
                        ? 'bg-emerald-400/20 text-emerald-300'
                        : prediction.next_day_prediction.direction === 'DOWN'
                          ? 'bg-rose-400/20 text-rose-300'
                          : 'bg-white/10 text-slate-200'
                    }`}
                  >
                    {prediction.next_day_prediction.direction === 'UP' ? (
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    ) : prediction.next_day_prediction.direction === 'DOWN' ? (
                      <ArrowDownRight className="h-3.5 w-3.5" />
                    ) : (
                      <Minus className="h-3.5 w-3.5" />
                    )}
                    {prediction.next_day_prediction.direction} (
                    {prediction.next_day_prediction.expected_delta_bps >= 0 ? '+' : ''}
                    {prediction.next_day_prediction.expected_delta_bps.toFixed(1)} bps)
                  </span>
                </div>

                <div className="mt-2 font-mono text-xs text-slate-300 tabular-nums">
                  90% CI Range: {formatRate(prediction.next_day_prediction.lower_band)} —{' '}
                  {formatRate(prediction.next_day_prediction.upper_band)}
                </div>

                {/* Top 3 Explainable Feature Drivers */}
                <div className="mt-4 space-y-2 border-t border-white/10 pt-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-indigo-200">
                    Top Explainable Feature Drivers
                  </div>
                  {prediction.next_day_prediction.feature_explanations.slice(0, 3).map((f) => (
                    <div
                      key={f.feature}
                      className="rounded-xl bg-white/10 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono font-semibold">
                        <span>{f.feature}</span>
                        <span
                          className={
                            f.impact_bps >= 0 ? 'text-emerald-300' : 'text-rose-300'
                          }
                        >
                          {f.impact_bps >= 0 ? '+' : ''}
                          {f.impact_bps.toFixed(1)} bps
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-300">{f.description}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 font-mono text-[10px] text-slate-300 tabular-nums">
                <span>
                  Dir Acc: {prediction.model_metadata.directional_accuracy_pct.toFixed(1)}%
                </span>
                <span>MAE: {prediction.model_metadata.mae_bps.toFixed(1)} bps</span>
                <span>Train N={prediction.model_metadata.training_points}</span>
              </div>
            </div>

            {/* 14-Day Forecast Fan Chart + Optimal Day Star Marker */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {prediction.horizon_days}-Day FX Trajectory & 90% Confidence Fan
                  </h3>
                  <p className="text-xs text-slate-500">
                    Historical 10d spot (solid) + Ridge ML projection (dashed) with optimal execution marker
                  </p>
                </div>

                {/* Optimal Day Gain Callout Pill */}
                <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-[#4338CA] tabular-nums">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                  <span>
                    Optimal Day +{prediction.best_day_recommendation.day_offset} (
                    {formatDateShort(prediction.best_day_recommendation.best_date)}):{' '}
                    {prediction.best_day_recommendation.expected_gain_amount >= 0 ? '+' : ''}
                    {formatCurrency(
                      prediction.best_day_recommendation.expected_gain_amount,
                      prediction.target_currency,
                      { decimals: 0 },
                    )}{' '}
                    ({prediction.best_day_recommendation.expected_gain_pct >= 0 ? '+' : ''}
                    {prediction.best_day_recommendation.expected_gain_pct.toFixed(2)}%)
                  </span>
                </div>
              </div>

              <div className="mt-4 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={combinedChartData}
                    margin={{ top: 14, right: 16, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid stroke="#F1F5F9" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={(v: string) => v.slice(5)}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={yDomain}
                      tickFormatter={(v: number) => v.toFixed(2)}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      axisLine={false}
                      tickLine={false}
                      width={58}
                    />
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0]?.payload as ChartSeriesPoint;
                        return (
                          <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-tooltip">
                            <div className="font-semibold text-slate-900">
                              {formatDateShort(String(label))}
                            </div>
                            <div className="mt-1.5 space-y-1 font-mono tabular-nums">
                              {pt.histRate !== null && (
                                <div className="text-slate-700">
                                  Spot Close: <strong>{formatRate(pt.histRate)}</strong>
                                </div>
                              )}
                              {pt.predRate !== null && (
                                <div className="text-[#4F46E5]">
                                  Forecast: <strong>{formatRate(pt.predRate)}</strong>
                                </div>
                              )}
                              {pt.lowerBand !== null && pt.upperBand !== null && (
                                <div className="text-[11px] text-slate-500">
                                  90% CI: {formatRate(pt.lowerBand)} – {formatRate(pt.upperBand)}
                                </div>
                              )}
                              {pt.isOptimal && (
                                <div className="font-sans font-semibold text-amber-600">
                                  ★ Optimal Execution Target
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      }}
                    />

                    {/* Stacked CI Band: transparent base + shaded indigo range */}
                    <Area
                      type="monotone"
                      dataKey="bandBase"
                      stackId="ci"
                      stroke="none"
                      fill="transparent"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="bandHeight"
                      stackId="ci"
                      stroke="none"
                      fill="#4F46E5"
                      fillOpacity={0.13}
                      isAnimationActive={false}
                    />

                    {/* Historical Solid Line */}
                    <Line
                      type="monotone"
                      dataKey="histRate"
                      stroke="#64748B"
                      strokeWidth={2}
                      dot={false}
                      connectNulls
                    />

                    {/* Forecast Dashed Line */}
                    <Line
                      type="monotone"
                      dataKey="predRate"
                      stroke="#4F46E5"
                      strokeWidth={2.5}
                      strokeDasharray="5 4"
                      dot={false}
                      connectNulls
                    />

                    {/* Today Divider & Optimal Star Marker */}
                    <ReferenceLine
                      x={prediction.spot_date}
                      stroke="#94A3B8"
                      strokeDasharray="3 3"
                      label={{ value: 'Today', position: 'top', fontSize: 10, fill: '#64748B' }}
                    />
                    <ReferenceLine
                      x={prediction.best_day_recommendation.best_date}
                      stroke="#F59E0B"
                      strokeDasharray="3 3"
                    />
                    <ReferenceDot
                      x={prediction.best_day_recommendation.best_date}
                      y={prediction.best_day_recommendation.predicted_rate}
                      r={7}
                      fill="#F59E0B"
                      stroke="#FFFFFF"
                      strokeWidth={2}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
                <strong className="text-slate-900">Model Rationale: </strong>
                {prediction.best_day_recommendation.rationale}
              </div>
            </div>
          </div>
        )
      )}

      {/* ROW 4: Best Time-of-Day / Market Session Timeline (00:00–24:00 IST) */}
      {prediction && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Best Time-of-Day & Market Liquidity Session Timeline (IST / UTC)
              </h3>
              <p className="text-xs text-slate-500">
                Live Clock: <span className="font-mono font-semibold text-slate-800">{prediction.session_advisory.current_ist_time}</span> • Recommended:{' '}
                <strong className="text-emerald-700">
                  {prediction.session_advisory.recommended_window_label}
                </strong>
              </p>
            </div>
            <StatusBadge tone="emerald">
              <Sparkles className="h-3.5 w-3.5" />
              Est. Spread Savings: {prediction.session_advisory.estimated_spread_savings_bps.toFixed(0)} bps (
              {formatCurrency(
                prediction.session_advisory.estimated_spread_savings_amount,
                prediction.target_currency,
                { decimals: 0 },
              )}
              )
            </StatusBadge>
          </div>

          {/* Visual 24h Band Track */}
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200">
            <div className="grid grid-cols-12 text-center text-[10px] font-semibold text-white">
              <div className="col-span-3 bg-slate-600 py-2 px-1">
                00:00–06:30 IST • Off-Hours
              </div>
              <div className="col-span-2 bg-amber-500 py-2 px-1">
                06:30–09:30 • APAC
              </div>
              <div className="col-span-4 bg-emerald-600 py-2 px-1">
                09:30–16:30 IST • India Onshore Core (Tightest INR)
              </div>
              <div className="col-span-3 bg-[#2563EB] py-2 px-1">
                18:30–22:30 IST • LDN–NY Peak
              </div>
            </div>
          </div>

          {/* Individual Session Cards */}
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {prediction.session_advisory.windows.map((win) => {
              const isRec =
                win.window_id === prediction.session_advisory.recommended_window_id;
              return (
                <div
                  key={win.window_id}
                  className={`rounded-2xl border p-3.5 text-xs transition ${
                    isRec
                      ? 'border-emerald-300 bg-emerald-50/40'
                      : 'border-slate-200 bg-slate-50/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{win.label}</span>
                    {win.is_open_now && <StatusBadge tone="emerald">Open Now</StatusBadge>}
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-slate-600">
                    <Clock className="h-3 w-3 text-slate-400" />
                    <span>{win.ist_range}</span>
                    <span className="text-slate-400">({win.utc_range})</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between tabular-nums">
                    <span className="text-slate-500">Typical Bank Spread:</span>
                    <span className="font-mono font-bold text-slate-900">
                      {win.typical_spread_bps.toFixed(0)} bps
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
                    {win.advisory_note}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ROW 5: Conversion Strategy Simulator */}
      {prediction && simulatorCards && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Conversion Strategy Simulator ({formatCurrency(prediction.amount, prediction.source_currency, { decimals: 0 })} → {prediction.target_currency})
              </h3>
              <p className="text-xs text-slate-500">
                Compare guaranteed spot settlement vs. optimal target date vs. 50/50 hedged tranche execution
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <input
                type="range"
                min={1000}
                max={Math.max(100000, simAmount * 2)}
                step={500}
                value={simAmount}
                onChange={(e) => setSimAmount(Number(e.target.value))}
                className="w-40 accent-[#5B4CE2]"
              />
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                {formatCurrency(simAmount, prediction.source_currency, { decimals: 0 })}
              </span>
            </div>
          </div>

          {planStagedMsg && (
            <div className="mt-3 flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-900">
              <span>{planStagedMsg}</span>
              <button
                type="button"
                onClick={() => setPlanStagedMsg(null)}
                className="text-indigo-700 hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            {/* Option 1: Convert 100% Today */}
            <div
              className={`rounded-2xl border p-4 transition ${
                simulatorCards.activeAction === 'CONVERT_NOW'
                  ? 'border-2 border-[#5B4CE2] bg-indigo-50/20'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">Convert 100% Today</span>
                {simulatorCards.activeAction === 'CONVERT_NOW' && (
                  <StatusBadge tone="indigo">Recommended</StatusBadge>
                )}
              </div>
              <div className="mt-3 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatCurrency(simulatorCards.todayTotal, prediction.target_currency, {
                  decimals: 0,
                })}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Guaranteed instant settlement @ {formatRate(prediction.spot_rate)} • Zero rate variance
              </div>
              <button
                type="button"
                onClick={() =>
                  setPlanStagedMsg(
                    `Staged Spot Execution: Convert 100% (${formatCurrency(simAmount, prediction.source_currency, { decimals: 0 })}) during ${prediction.session_advisory.recommended_window_label}.`,
                  )
                }
                className="mt-4 w-full rounded-full border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Stage Spot Order
              </button>
            </div>

            {/* Option 2: Wait for Optimal Day */}
            <div
              className={`rounded-2xl border p-4 transition ${
                simulatorCards.activeAction === 'WAIT_FOR_OPTIMAL_DAY'
                  ? 'border-2 border-[#5B4CE2] bg-indigo-50/20'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">
                  Wait for Optimal Day (+{prediction.best_day_recommendation.day_offset}d)
                </span>
                {simulatorCards.activeAction === 'WAIT_FOR_OPTIMAL_DAY' ? (
                  <StatusBadge tone="indigo">Recommended</StatusBadge>
                ) : (
                  <StatusBadge tone="amber">Higher Variance</StatusBadge>
                )}
              </div>
              <div className="mt-3 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatCurrency(simulatorCards.optTotal, prediction.target_currency, {
                  decimals: 0,
                })}
              </div>
              <div className="mt-1 text-xs font-medium text-emerald-700 tabular-nums">
                {simulatorCards.optGain >= 0 ? '+' : ''}
                {formatCurrency(simulatorCards.optGain, prediction.target_currency, {
                  decimals: 0,
                })}{' '}
                vs today • Target {formatRate(prediction.best_day_recommendation.predicted_rate)}
              </div>
              <button
                type="button"
                onClick={() =>
                  setPlanStagedMsg(
                    `Staged Target Limit Order: Convert 100% on ${prediction.best_day_recommendation.best_date} at limit ${formatRate(prediction.best_day_recommendation.predicted_rate)}.`,
                  )
                }
                className="mt-4 w-full rounded-full border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Stage Limit Order
              </button>
            </div>

            {/* Option 3: Smart 50/50 Tranche Split */}
            <div
              className={`rounded-2xl border p-4 transition ${
                simulatorCards.activeAction === 'TRANCHE_SPLIT_50_50'
                  ? 'border-2 border-[#5B4CE2] bg-indigo-50/20'
                  : 'border-slate-200 bg-white'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">
                  Smart 50/50 Tranche Split
                </span>
                {simulatorCards.activeAction === 'TRANCHE_SPLIT_50_50' ? (
                  <StatusBadge tone="indigo">Recommended</StatusBadge>
                ) : (
                  <StatusBadge tone="emerald">Balanced</StatusBadge>
                )}
              </div>
              <div className="mt-3 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatCurrency(simulatorCards.splitTotal, prediction.target_currency, {
                  decimals: 0,
                })}
              </div>
              <div className="mt-1 text-xs font-medium text-indigo-700 tabular-nums">
                50% locked today + 50% target on Day +{prediction.best_day_recommendation.day_offset} (
                {simulatorCards.splitGain >= 0 ? '+' : ''}
                {formatCurrency(simulatorCards.splitGain, prediction.target_currency, {
                  decimals: 0,
                })}
                )
              </div>
              <button
                type="button"
                onClick={() =>
                  setPlanStagedMsg(
                    `Staged Smart 50/50 Tranche Plan: ${formatCurrency(simAmount / 2, prediction.source_currency, { decimals: 0 })} spot during ${prediction.session_advisory.recommended_window_label} + ${formatCurrency(simAmount / 2, prediction.source_currency, { decimals: 0 })} limit @ ${formatRate(prediction.best_day_recommendation.predicted_rate)}.`,
                  )
                }
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#5B4CE2] py-2 text-xs font-semibold text-white hover:bg-[#4F46E5]"
              >
                <TrendingUp className="h-3.5 w-3.5" />
                Stage Execution Plan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
