import React from 'react';
import { LucideIcon } from 'lucide-react';

interface HeroKpiCardProps {
  label: string;
  value: string;
  icon: LucideIcon;
  deltaText?: string;
  deltaTone?: 'positive' | 'negative' | 'neutral';
  subtext?: string;
}

export const HeroKpiCard: React.FC<HeroKpiCardProps> = ({
  label,
  value,
  icon: Icon,
  deltaText,
  deltaTone = 'positive',
  subtext,
}) => {
  const deltaClasses =
    deltaTone === 'positive'
      ? 'text-emerald-300'
      : deltaTone === 'negative'
        ? 'text-rose-300'
        : 'text-slate-200';

  return (
    <div className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#0F172A] to-[#1E3A8A] p-5 text-white shadow-card">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-300">{label}</span>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10">
          <Icon className="h-4 w-4 text-white" />
        </span>
      </div>
      <div
        title={value}
        className="mt-3 truncate text-2xl xl:text-[26px] font-bold leading-[1.15] tracking-tight tabular-nums"
      >
        {value}
      </div>
      {(deltaText || subtext) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          {deltaText && (
            <span
              className={`inline-flex items-center rounded-md bg-white/10 px-2 py-0.5 font-medium tabular-nums ${deltaClasses}`}
            >
              {deltaText}
            </span>
          )}
          {subtext && <span className="text-slate-300">{subtext}</span>}
        </div>
      )}
    </div>
  );
};

interface SiblingKpiCardProps {
  label: string;
  value: string;
  unit?: string;
  icon?: LucideIcon;
  badgeText?: string;
  badgeTone?: 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
  subtext?: string;
  onClick?: () => void;
}

const SIBLING_BADGE_TONES = {
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
};

export const SiblingKpiCard: React.FC<SiblingKpiCardProps> = ({
  label,
  value,
  unit,
  icon: Icon,
  badgeText,
  badgeTone = 'slate',
  subtext,
  onClick,
}) => (
  <div
    onClick={onClick}
    className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-card transition ${
      onClick ? 'cursor-pointer hover:border-blue-300 hover:shadow-card-hover' : ''
    }`}
  >
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      {Icon && (
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-50 text-slate-600">
          <Icon className="h-4 w-4" />
        </span>
      )}
    </div>
    <div className="mt-3 flex items-baseline gap-1 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
      <span>{value}</span>
      {unit && <span className="text-sm font-medium text-slate-500">{unit}</span>}
    </div>
    {(badgeText || subtext) && (
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {badgeText && (
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 font-medium tabular-nums ${SIBLING_BADGE_TONES[badgeTone]}`}
          >
            {badgeText}
          </span>
        )}
        {subtext && <span className="text-slate-500">{subtext}</span>}
      </div>
    )}
  </div>
);

interface ActionKpiCardProps {
  title: string;
  count: number;
  currencyPrefix?: string;
  amount: string;
  ctaLabel: string;
  onAction: () => void;
  tone?: 'default' | 'warning' | 'danger';
  sublabel?: string;
}

export const ActionKpiCard: React.FC<ActionKpiCardProps> = ({
  title,
  count,
  currencyPrefix = 'INR',
  amount,
  ctaLabel,
  onAction,
  tone = 'default',
  sublabel,
}) => {
  const countColor =
    tone === 'danger'
      ? 'text-rose-600'
      : tone === 'warning'
        ? 'text-amber-600'
        : 'text-slate-400';

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card transition hover:border-blue-300 hover:shadow-card-hover">
      <div className="flex items-center justify-between">
        <div className="text-xs font-medium text-slate-500">
          {title}{' '}
          <span className={`font-semibold tabular-nums ${countColor}`}>({count})</span>
        </div>
        {sublabel && <span className="text-[11px] font-medium text-slate-400">{sublabel}</span>}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div
          title={`${currencyPrefix} ${amount}`}
          className="min-w-0 truncate text-xl font-bold tracking-tight text-slate-900 tabular-nums"
        >
          <span className="mr-1 text-xs font-medium text-slate-400">{currencyPrefix}</span>
          {amount}
        </div>
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 rounded-full bg-[#5B4CE2] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#4F46E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B4CE2] focus-visible:ring-offset-2"
        >
          {ctaLabel}
        </button>
      </div>
    </div>
  );
};
