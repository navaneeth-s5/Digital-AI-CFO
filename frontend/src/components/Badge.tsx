import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { InvoiceDocType, SupportedCurrency } from '../types';

export type BadgeTone =
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'indigo'
  | 'sky'
  | 'slate'
  | 'teal'
  | 'orange';

const TONE_CLASSES: Record<BadgeTone, string> = {
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  amber: 'bg-amber-50 text-amber-700 border-amber-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  sky: 'bg-sky-50 text-sky-700 border-sky-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
  teal: 'bg-teal-50 text-teal-700 border-teal-200',
  orange: 'bg-orange-50 text-orange-700 border-orange-200',
};

export const StatusBadge: React.FC<{
  tone: BadgeTone;
  children: React.ReactNode;
  className?: string;
}> = ({ tone, children, className = '' }) => (
  <span
    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tabular-nums ${TONE_CLASSES[tone]} ${className}`}
  >
    {children}
  </span>
);

export const DocTypeBadge: React.FC<{ docType: InvoiceDocType }> = ({ docType }) => {
  switch (docType) {
    case 'PO_INVOICE':
      return <StatusBadge tone="indigo">PO Invoice</StatusBadge>;
    case 'NON_PO_INVOICE':
      return <StatusBadge tone="slate">Non-PO Invoice</StatusBadge>;
    case 'CREDIT_NOTE':
      return <StatusBadge tone="teal">Credit Note</StatusBadge>;
    case 'DEBIT_NOTE':
      return <StatusBadge tone="orange">Debit Note</StatusBadge>;
  }
};

export const OcrConfidenceBadge: React.FC<{ confidence: number }> = ({ confidence }) => {
  const pct = Math.round(confidence * 100);
  if (pct >= 90) {
    return (
      <StatusBadge tone="emerald">
        <CheckCircle2 className="h-3 w-3" />
        {pct}% Verified
      </StatusBadge>
    );
  }
  if (pct >= 75) {
    return (
      <StatusBadge tone="amber">
        <Clock className="h-3 w-3" />
        {pct}% Review
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone="rose">
      <AlertTriangle className="h-3 w-3" />
      {pct}% Low
    </StatusBadge>
  );
};

export const CurrencyChip: React.FC<{ currency: SupportedCurrency; className?: string }> = ({
  currency,
  className = '',
}) => (
  <span
    className={`inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 ${className}`}
  >
    {currency}
  </span>
);

export const ExtraFieldPill: React.FC<{ kind: 'RAW' | 'CUSTOM' }> = ({ kind }) => (
  <span
    className={`ml-1.5 inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
      kind === 'RAW'
        ? 'bg-indigo-100 text-indigo-700'
        : 'bg-amber-100 text-amber-800'
    }`}
  >
    {kind}
  </span>
);

export const SignalSeverityBadge: React.FC<{
  severity: 'High' | 'Medium' | 'Low';
  kind?: 'risk' | 'opportunity';
}> = ({ severity, kind = 'risk' }) => {
  if (severity === 'High' && kind === 'opportunity') {
    return (
      <StatusBadge tone="emerald">
        <TrendingUp className="h-3 w-3" />
        High Opportunity
      </StatusBadge>
    );
  }
  if (severity === 'High') {
    return (
      <StatusBadge tone="rose">
        <ShieldAlert className="h-3 w-3" />
        High Risk
      </StatusBadge>
    );
  }
  if (severity === 'Medium') {
    return (
      <StatusBadge tone="amber">
        <Sparkles className="h-3 w-3" />
        Medium
      </StatusBadge>
    );
  }
  return <StatusBadge tone="sky">Low</StatusBadge>;
};
