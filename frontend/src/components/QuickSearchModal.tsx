import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Briefcase,
  FileText,
  Landmark,
  Search,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { useRole } from '../context/RoleContext';

interface QuickNavItem {
  id: string;
  label: string;
  subtitle: string;
  route: string;
  group: string;
  icon: React.FC<{ className?: string }>;
  switchRole?: 'MSME_OWNER' | 'BANK_RM';
  openSetup?: boolean;
}

const QUICK_ITEMS: QuickNavItem[] = [
  {
    id: 'nav-setup',
    label: 'Setup Organization / Add Bank Account',
    subtitle: 'Create MSME business profile or link a Bank / FX account',
    route: '/',
    group: 'Onboarding',
    icon: Landmark,
    openSetup: true,
  },
  {
    id: 'nav-cockpit',
    label: 'Executive Dashboard Cockpit',
    subtitle: 'Liquidity KPIs, 30d Forecast & Signals',
    route: '/',
    group: 'Navigation',
    icon: Landmark,
  },
  {
    id: 'nav-bank',
    label: 'Bank Statement Importer ("Add Everything")',
    subtitle: 'Stage CSV/TSV/XLSX/PDF, Edit Cells, Commit & Reconcile',
    route: '/bank-import',
    group: 'Workflows',
    icon: Upload,
  },
  {
    id: 'nav-invoices',
    label: 'Invoice Intelligence & OCR Studio',
    subtitle: 'Multi-file PDF/Image OCR, Buddhist Era Dates, Line-Item Drawer',
    route: '/invoices',
    group: 'Workflows',
    icon: FileText,
  },
  {
    id: 'nav-fx',
    label: 'FX & Currency Prediction Studio',
    subtitle: 'Multi-Currency Wallet, T+1 Ridge Forecast, IST Session Windows',
    route: '/fx-studio',
    group: 'Treasury',
    icon: TrendingUp,
  },
  {
    id: 'nav-cashflow',
    label: 'Cash Flow & Working Capital',
    subtitle: 'Stress/Base/Optimistic Simulator, Z-Score Anomalies, OD Referral',
    route: '/cash-flow',
    group: 'Analytics',
    icon: BarChart3,
  },
  {
    id: 'nav-apar',
    label: 'Receivables & Payables Ageing',
    subtitle: '0-30, 31-60, 61-90, 90+ Ageing Buckets & Priority Reminders',
    route: '/ap-ar',
    group: 'Analytics',
    icon: FileText,
  },
  {
    id: 'nav-rm',
    label: 'Bank RM Portfolio 360',
    subtitle: 'Switch to Bank RM Mode & Inspect Consented Client Briefs',
    route: '/rm-portfolio',
    group: 'RM Portal',
    icon: Briefcase,
    switchRole: 'BANK_RM',
  },
  {
    id: 'nav-gov',
    label: 'Agentic Telemetry & Consent Center',
    subtitle: 'Grant/Revoke Consent, Model Runs & SHA Audit Logs',
    route: '/governance',
    group: 'Governance',
    icon: ShieldCheck,
  },
  {
    id: 'nav-ai',
    label: 'AI CFO Assistant (Full Screen)',
    subtitle: 'Grounded Q&A with clickable financial citations',
    route: '/assistant',
    group: 'AI Copilot',
    icon: Sparkles,
  },
];

export const QuickSearchModal: React.FC = () => {
  const { searchOpen, setSearchOpen, setActorRole, openSetupModal } = useRole();
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    if (!searchOpen) {
      setQuery('');
      return;
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSearchOpen(false);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [searchOpen, setSearchOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return QUICK_ITEMS;
    return QUICK_ITEMS.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.subtitle.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q),
    );
  }, [query]);

  if (!searchOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/35 px-4 pt-20 backdrop-blur-[1px]"
      onClick={() => setSearchOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Quick Search"
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to workspace, workflow, FX studio, RM portal..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setSearchOpen(false)}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">
              No matching workspaces or commands for "{query}".
            </div>
          ) : (
            filtered.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.switchRole) setActorRole(item.switchRole);
                    if (item.openSetup) {
                      openSetupModal('org');
                    } else {
                      navigate(item.route);
                    }
                    setSearchOpen(false);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-indigo-50/70"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-sm font-medium text-slate-900">{item.label}</div>
                      <div className="text-xs text-slate-500">{item.subtitle}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      {item.group}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
