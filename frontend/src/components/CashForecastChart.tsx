import React from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { CashflowForecastResponse, ForecastPoint } from '../types';
import { formatDateShort, formatINR } from '../utils/format';

interface CashForecastChartProps {
  forecast: CashflowForecastResponse;
  horizon: 30 | 180;
  onHorizonChange: (h: 30 | 180) => void;
  pointsOverride?: ForecastPoint[];
  onSimulateClick?: () => void;
  scenarioLabel?: string;
}

export const CashForecastChart: React.FC<CashForecastChartProps> = ({
  forecast,
  horizon,
  onHorizonChange,
  pointsOverride,
  onSimulateClick,
  scenarioLabel,
}) => {
  const points = pointsOverride ?? forecast.points;
  const hasPoints = points.length > 0;
  const minProjected = hasPoints
    ? points.reduce(
        (min, p) => Math.min(min, p.projected_balance_inr),
        points[0].projected_balance_inr,
      )
    : forecast.min_projected_balance_inr;
  const firstShortfall = points.find((p) => p.projected_balance_inr < 0 || p.shortfall_flag);
  const hasShortfall = Boolean(firstShortfall) || forecast.shortfall_detected;
  const maxGap = minProjected < 0 ? Math.abs(minProjected) : forecast.max_gap_inr;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">Cash Forecast</h2>
            {scenarioLabel && (
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                {scenarioLabel}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Projected cash balance & outflows with 90% confidence band ({forecast.confidence_pct.toFixed(1)}% calibration)
          </p>
        </div>

        <div className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => onHorizonChange(30)}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              horizon === 30
                ? 'bg-white text-[#4F46E5] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            30-Day Daily
          </button>
          <button
            type="button"
            onClick={() => onHorizonChange(180)}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              horizon === 180
                ? 'bg-white text-[#4F46E5] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            6-Month Monthly
          </button>
        </div>
      </div>

      <div className="mt-4 h-72 w-full">
        {!hasPoints ? (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-xs text-slate-500">
            No forecast trajectory points yet. Add a bank balance or import bank statements to generate a projection.
          </div>
        ) : (
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
            <defs>
              <linearGradient id="cashIndigoFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.22} />
                <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id="bandFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#818CF8" stopOpacity={0.14} />
                <stop offset="100%" stopColor="#818CF8" stopOpacity={0.03} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#F1F5F9" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={(val: string) => val.slice(5)}
              tick={{ fontSize: 11, fill: '#64748B' }}
              axisLine={false}
              tickLine={false}
              minTickGap={24}
            />
            <YAxis
              domain={
                forecast.min_projected_balance_inr > 0
                  ? ['auto', 'auto']
                  : [0, 'auto']
              }
              tickFormatter={(v: number) => formatINR(v, { compact: true })}
              tick={{ fontSize: 11, fill: '#64748B' }}
              axisLine={false}
              tickLine={false}
              width={66}
            />
            {forecast.min_projected_balance_inr <= 0 && (
              <ReferenceLine
                y={0}
                stroke="#F43F5E"
                strokeDasharray="4 4"
                strokeWidth={1.5}
                label={{
                value: '₹0 Zero Buffer',
                position: 'insideTopRight',
                fill: '#BE123C',
                fontSize: 10,
              }}
            />
            )}
            <Tooltip
              cursor={{ stroke: '#CBD5E1', strokeWidth: 1, strokeDasharray: '3 3' }}
              content={({ active, payload, label }) => {
                if (!active || !payload || payload.length === 0) return null;
                const pt = payload[0]?.payload as ForecastPoint;
                return (
                  <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-tooltip">
                    <div className="font-semibold text-slate-900">{formatDateShort(String(label))}</div>
                    <div className="mt-2 space-y-1 tabular-nums">
                      <div className="flex items-center justify-between gap-5">
                        <span className="text-slate-500">Projected Balance:</span>
                        <span
                          className={`font-bold ${
                            pt.projected_balance_inr < 0 ? 'text-rose-600' : 'text-[#4F46E5]'
                          }`}
                        >
                          {formatINR(pt.projected_balance_inr)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-5">
                        <span className="text-slate-500">90% CI Band:</span>
                        <span className="font-mono text-slate-700">
                          {formatINR(pt.lower_band_inr, { compact: true })} –{' '}
                          {formatINR(pt.upper_band_inr, { compact: true })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-5">
                        <span className="text-slate-500">Daily Outflow:</span>
                        <span className="font-medium text-slate-700">
                          {formatINR(pt.projected_outflow_inr)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-5">
                        <span className="text-slate-500">Daily Inflow:</span>
                        <span className="font-medium text-emerald-700">
                          +{formatINR(pt.projected_inflow_inr)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="upper_band_inr"
              stroke="none"
              fill="url(#bandFill)"
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="projected_balance_inr"
              stroke="#4F46E5"
              strokeWidth={2.25}
              fill="url(#cashIndigoFill)"
              name="Projected Cash Balance"
            />
            <Line
              type="monotone"
              dataKey="projected_outflow_inr"
              stroke="#334155"
              strokeWidth={1.5}
              dot={false}
              name="Projected Outflows"
            />
          </ComposedChart>
        </ResponsiveContainer>
        )}
      </div>

      {/* Bottom Embedded Health / Shortfall Banner */}
      <div
        className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
          hasShortfall && minProjected < 0
            ? 'border-amber-200 bg-amber-50 text-amber-900'
            : hasShortfall
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
        }`}
      >
        <div className="flex items-center gap-2">
          {hasShortfall ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          )}
          <span className="font-medium tabular-nums">
            {hasShortfall
              ? `Potential ${formatINR(maxGap, { compact: true })} cash gap detected (${
                  firstShortfall?.date || forecast.shortfall_date || 'upcoming window'
                }) — Review collections or explore OD bridge.`
              : `Healthy Position — Minimum projected balance stays above ${formatINR(minProjected, { compact: true })}.`}
          </span>
        </div>
        {onSimulateClick && (
          <button
            type="button"
            onClick={onSimulateClick}
            className="inline-flex items-center gap-1 font-semibold text-[#4F46E5] hover:underline"
          >
            Simulate Scenario
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
