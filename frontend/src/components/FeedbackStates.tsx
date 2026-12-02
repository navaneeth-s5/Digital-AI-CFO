import React from 'react';
import { AlertTriangle, Lock, LucideIcon, RefreshCw, ShieldAlert } from 'lucide-react';
import { ApiError } from '../api/client';

export const SkeletonCard: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-card ${className}`}>
    <div className="h-3 w-28 animate-pulse rounded bg-slate-200/80" />
    <div className="mt-4 h-8 w-40 animate-pulse rounded bg-slate-200/80" />
    <div className="mt-3 h-3 w-32 animate-pulse rounded bg-slate-200/70" />
  </div>
);

export const SkeletonChartCard: React.FC<{ heightClass?: string }> = ({
  heightClass = 'h-72',
}) => (
  <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
    <div className="flex items-center justify-between">
      <div className="space-y-2">
        <div className="h-4 w-36 animate-pulse rounded bg-slate-200/80" />
        <div className="h-3 w-52 animate-pulse rounded bg-slate-200/70" />
      </div>
      <div className="h-8 w-36 animate-pulse rounded-full bg-slate-200/70" />
    </div>
    <div className={`mt-5 w-full animate-pulse rounded-xl bg-slate-100 ${heightClass}`} />
  </div>
);

export const ErrorBanner: React.FC<{
  error: unknown;
  onRetry?: () => void;
  className?: string;
}> = ({ error, onRetry, className = '' }) => {
  const apiErr = error instanceof ApiError ? error : null;
  const message = error instanceof Error ? error.message : String(error || 'Unexpected error');

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
        <div>
          <div className="font-semibold">
            {apiErr ? `${apiErr.code} (HTTP ${apiErr.status})` : 'Request Error'}
          </div>
          <div className="text-xs text-rose-800">{message}</div>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-full border border-rose-300 bg-white px-3 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      )}
    </div>
  );
};

export const ConsentShieldCard: React.FC<{
  code: string;
  message: string;
  title?: string;
  primaryCtaLabel?: string;
  onPrimaryCta?: () => void;
  secondaryCtaLabel?: string;
  onSecondaryCta?: () => void;
}> = ({
  code,
  message,
  title,
  primaryCtaLabel,
  onPrimaryCta,
  secondaryCtaLabel,
  onSecondaryCta,
}) => {
  const isConsentRevoked = code.includes('CONSENT');
  return (
    <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-card">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
        {isConsentRevoked ? <Lock className="h-7 w-7" /> : <ShieldAlert className="h-7 w-7" />}
      </div>
      <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-0.5 font-mono text-xs font-semibold text-rose-700">
        HTTP 403 • {code}
      </div>
      <h3 className="mt-3 text-lg font-semibold text-slate-900">
        {title ||
          (isConsentRevoked
            ? 'Customer Consent Required / Revoked'
            : 'Role-Based Access Boundary Enforced')}
      </h3>
      <p className="mx-auto mt-1.5 max-w-xl text-sm text-slate-600">{message}</p>
      <p className="mx-auto mt-2 max-w-lg text-xs text-slate-400">
        This denial has been synchronously logged to the immutable governance audit trail.
      </p>
      {(primaryCtaLabel || secondaryCtaLabel) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {primaryCtaLabel && onPrimaryCta && (
            <button
              type="button"
              onClick={onPrimaryCta}
              className="rounded-full bg-[#5B4CE2] px-5 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] transition"
            >
              {primaryCtaLabel}
            </button>
          )}
          {secondaryCtaLabel && onSecondaryCta && (
            <button
              type="button"
              onClick={onSecondaryCta}
              className="rounded-full border border-slate-200 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
            >
              {secondaryCtaLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export const EmptyState: React.FC<{
  icon: LucideIcon;
  title: string;
  description: string;
  primaryAction?: { label: string; onClick: () => void };
  secondaryAction?: { label: string; onClick: () => void };
}> = ({ icon: Icon, title, description, primaryAction, secondaryAction }) => (
  <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-10 text-center shadow-card">
    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-[#5B4CE2]">
      <Icon className="h-6 w-6" />
    </div>
    <h3 className="mt-3 text-base font-semibold text-slate-900">{title}</h3>
    <p className="mt-1 max-w-md text-sm text-slate-500">{description}</p>
    {(primaryAction || secondaryAction) && (
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
        {primaryAction && (
          <button
            type="button"
            onClick={primaryAction.onClick}
            className="rounded-full bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] transition"
          >
            {primaryAction.label}
          </button>
        )}
        {secondaryAction && (
          <button
            type="button"
            onClick={secondaryAction.onClick}
            className="rounded-full border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition"
          >
            {secondaryAction.label}
          </button>
        )}
      </div>
    )}
  </div>
);
