import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Bot,
  Briefcase,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Info,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { useRole } from '../context/RoleContext';
import { AssistantDrawer } from './AssistantDrawer';
import { QuickSearchModal } from './QuickSearchModal';
import { SetupWorkspaceModal } from './SetupWorkspaceModal';

interface NavGroup {
  header: string;
  items: Array<{
    label: string;
    to: string;
    icon: React.FC<{ className?: string }>;
    rmBadge?: string;
    msmeOnly?: boolean;
    rmOnly?: boolean;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    header: 'MSME COCKPIT',
    items: [
      { label: 'Executive Dashboard', to: '/', icon: LayoutDashboard },
      { label: 'Cash Flow & WC', to: '/cash-flow', icon: BarChart3 },
      { label: 'AI CFO Assistant', to: '/assistant', icon: Bot },
    ],
  },
  {
    header: 'OPERATIONS & INGESTION',
    items: [
      { label: 'Bank Importer', to: '/bank-import', icon: FileSpreadsheet },
      { label: 'Invoice & OCR Studio', to: '/invoices', icon: FileText },
      { label: 'Receivables & Payables', to: '/ap-ar', icon: Wallet },
    ],
  },
  {
    header: 'TREASURY & FX',
    items: [{ label: 'FX & Prediction Studio', to: '/fx-studio', icon: TrendingUp }],
  },
  {
    header: 'BANK RM PORTAL',
    items: [
      { label: 'RM Portfolio 360', to: '/rm-portfolio', icon: Briefcase, rmBadge: 'Consent' },
    ],
  },
  {
    header: 'GOVERNANCE',
    items: [
      { label: 'Telemetry & Consent', to: '/governance', icon: ShieldCheck },
      { label: 'Settings', to: '/settings', icon: Settings },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Executive Dashboard',
  '/cash-flow': 'Cash Flow & Working Capital',
  '/forecast': 'Cash Flow & Working Capital',
  '/assistant': 'AI CFO Assistant',
  '/bank-import': 'Bank Statement Importer ("Add Everything")',
  '/statements': 'Bank Statement Importer ("Add Everything")',
  '/invoices': 'Invoice Intelligence & OCR Studio',
  '/ap-ar': 'Receivables & Payables Ageing',
  '/fx-studio': 'FX & Currency Prediction Studio',
  '/fx': 'FX & Currency Prediction Studio',
  '/rm-portfolio': 'Bank RM Portfolio Intelligence',
  '/rm': 'Bank RM Portfolio Intelligence',
  '/governance': 'Agentic Governance, Consent & Audit',
  '/settings': 'Workspace & CFO Settings',
};

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user,
    logout,
    toast,
    dismissToast,
    actorRole,
    actorName,
    actorTitle,
    clients,
    clientsLoading,
    clientId,
    activeClient,
    viewMode,
    setViewMode,
    setClientId,
    setAssistantOpen,
    setSearchOpen,
    openSetupModal,
  } = useRole();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const pageTitle = ROUTE_TITLES[location.pathname] || 'SME Digital CFO';

  const handleModeSwitch = (mode: 'msme' | 'rm') => {
    setViewMode(mode);
    if (mode === 'rm') {
      navigate('/rm-portfolio');
    } else if (location.pathname.startsWith('/rm')) {
      navigate('/');
    }
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#081B4B] text-white">
      {/* Brand Header */}
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#5B4CE2] to-[#2563EB] shadow-sm">
            <Landmark className="h-5 w-5 text-white" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">SME Digital CFO</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-indigo-200/80">
              CBS-Independent Engine
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-lg p-1 text-slate-300 hover:bg-white/10 lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Mode Status Pill */}
      <div className="px-4 pt-3.5 pb-1">
        <div
          className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
            viewMode === 'rm'
              ? 'border-blue-400/30 bg-blue-500/15 text-blue-100'
              : 'border-indigo-400/25 bg-white/5 text-indigo-100'
          }`}
        >
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-emerald-300" />
            <span className="font-medium">
              {viewMode === 'rm' ? 'Bank RM Mode' : 'MSME CFO Mode'}
            </span>
          </div>
          <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px]">
            {actorRole}
          </span>
        </div>
      </div>

      {/* Grouped Navigation */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.filter(
          (group) =>
            group.header !== 'BANK RM PORTAL' ||
            actorRole === 'BANK_RM' ||
            actorRole === 'AUDITOR',
        ).map((group) => (
          <div key={group.header}>
            <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400/75">
              {group.header}
            </div>
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-medium transition ${
                        isActive
                          ? viewMode === 'rm'
                            ? 'bg-[#2563EB] text-white shadow-sm'
                            : 'bg-[#5B4CE2] text-white shadow-sm'
                          : 'text-slate-300/85 hover:bg-white/[0.06] hover:text-white'
                      }`
                    }
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.rmBadge && (
                      <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-200">
                        {item.rmBadge}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Bottom Entity & Actor Summary */}
      <div className="border-t border-white/10 p-3">
        <div className="rounded-xl bg-white/5 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <UserCheck className="h-3.5 w-3.5 text-emerald-300" />
            <span className="truncate">{actorName}</span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-300/80">{actorTitle}</div>
          <div className="mt-2 truncate border-t border-white/10 pt-2 font-mono text-[10px] text-slate-400">
            Tenant: {clientId || 'Not configured'}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">
        <div className="fixed inset-y-0 left-0 z-30 w-64">{SidebarContent}</div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div className="w-64" onClick={(e) => e.stopPropagation()}>
            {SidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Topbar */}
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
          <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-3 px-4 sm:px-6">
            {/* Left: Mobile toggle + Title + Entity Selector */}
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold tracking-tight text-slate-900 sm:text-lg">
                  {pageTitle}
                </h1>
              </div>

              {/* Entity Selector Pill or Empty Workspace Setup CTA */}
              {clientsLoading && clients.length === 0 ? (
                <div className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs text-slate-500 xl:flex">
                  <Building2 className="h-3.5 w-3.5 text-slate-400" />
                  <span>Loading organizations...</span>
                </div>
              ) : clients.length === 0 ? (
                <div className="hidden items-center gap-2 xl:flex shrink-0">
                  <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                    No Organization
                  </span>
                  <button
                    type="button"
                    onClick={() => openSetupModal('org')}
                    className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#5B4CE2] px-3 py-1 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4F46E5]"
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0" />
                    Setup Workspace
                  </button>
                </div>
              ) : (
                <div className="hidden items-center gap-2 xl:flex">
                  <div className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1">
                    <Building2 className="h-3.5 w-3.5 text-slate-500" />
                    <select
                      aria-label="Select MSME Entity"
                      value={clientId}
                      onChange={(e) => setClientId(e.target.value)}
                      className="max-w-[200px] bg-transparent text-xs font-medium text-slate-700 focus:outline-none"
                    >
                      {clients.map((c) => (
                        <option key={c.client_id} value={c.client_id}>
                          {c.business_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => openSetupModal('org')}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-[#4338CA] transition hover:bg-indigo-100"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Setup Organization
                  </button>
                </div>
              )}
            </div>

            {/* Right: View Mode Switcher (RM/Auditor only), User Profile, Search, Ask AI CFO */}
            <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
              {(actorRole === 'BANK_RM' || actorRole === 'AUDITOR') && (
                <div className="hidden items-center rounded-full border border-slate-200 bg-slate-100 p-1 md:inline-flex shrink-0">
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('msme')}
                    className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition ${
                      viewMode === 'msme'
                        ? 'bg-white text-[#4F46E5] shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    MSME Digital CFO
                  </button>
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('rm')}
                    className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition ${
                      viewMode === 'rm'
                        ? 'bg-[#2563EB] text-white shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Bank RM Intelligence
                  </button>
                </div>
              )}

              {/* Authenticated User Profile & Sign Out */}
              <div className="hidden shrink-0 items-center gap-2 rounded-full border border-slate-200 bg-slate-50 py-1 pr-1.5 pl-3 sm:flex">
                <div className="flex flex-col text-right leading-tight">
                  <span className="whitespace-nowrap text-[11px] font-semibold text-slate-900">
                    {user?.full_name || actorName}
                  </span>
                  <span className="whitespace-nowrap text-[10px] text-slate-500">{user?.email || ''}</span>
                </div>
                <span className="whitespace-nowrap rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#5B4CE2]">
                  {user?.role || actorRole}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Sign Out"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 transition hover:bg-rose-50 hover:text-rose-700 hover:ring-rose-200"
                >
                  <LogOut className="h-3 w-3 shrink-0" />
                  <span>Sign Out</span>
                </button>
              </div>

              {/* Search Command Trigger */}
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-white"
              >
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <span className="hidden sm:inline">Search</span>
                <kbd className="hidden rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-400 shadow-sm sm:inline">
                  ⌘K
                </kbd>
              </button>

              {/* Ask AI CFO Trigger */}
              <button
                type="button"
                onClick={() => setAssistantOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4F46E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5B4CE2] focus-visible:ring-offset-2"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ask AI CFO</span>
                <kbd className="hidden rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-100 lg:inline">
                  ⌘J
                </kbd>
              </button>
            </div>
          </div>

          {/* Cobalt Governance Strip when in Bank RM Mode */}
          {viewMode === 'rm' && (
            <div className="border-t border-blue-200 bg-[#EFF6FF] px-4 py-1.5 text-xs text-blue-900 sm:px-6">
              <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium">
                  <Briefcase className="h-3.5 w-3.5 text-[#2563EB]" />
                  <span>
                    Bank RM Intelligence Mode • Consented Portfolio View • Purpose: RM Advisory
                  </span>
                </div>
                <span className="font-mono text-[11px] text-blue-700">
                  Active Actor: {actorName} ({actorRole})
                </span>
              </div>
            </div>
          )}

          {/* Subtle Entity Strip on smaller screens */}
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-4 py-1.5 text-xs text-slate-600 xl:hidden">
            {activeClient ? (
              <>
                <div className="flex min-w-0 items-center gap-2">
                  <select
                    aria-label="Select MSME Entity Mobile"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    className="max-w-[200px] truncate bg-transparent font-medium text-slate-700 focus:outline-none"
                  >
                    {clients.map((c) => (
                      <option key={c.client_id} value={c.client_id}>
                        {c.business_name}
                      </option>
                    ))}
                  </select>
                  <span className="hidden font-mono text-[11px] text-slate-400 sm:inline">
                    GSTIN: {activeClient.gstin || 'Unregistered'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openSetupModal('org')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#4338CA]"
                >
                  <Plus className="h-3 w-3" />
                  Setup Org
                </button>
              </>
            ) : (
              <>
                <span className="font-medium text-amber-800">
                  Workspace Restored (No Organization)
                </span>
                <button
                  type="button"
                  onClick={() => openSetupModal('org')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#5B4CE2] px-3 py-0.5 text-[11px] font-semibold text-white"
                >
                  <Plus className="h-3 w-3" />
                  Setup Workspace
                </button>
              </>
            )}
          </div>
        </header>

        {/* Main Workspace Container */}
        <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6">{children}</main>
      </div>

      {/* Global Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-5 bottom-5 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-lg transition-all ${
            toast.tone === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : toast.tone === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-slate-200 bg-white text-slate-800'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          ) : toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[#5B4CE2]" />
          )}
          <span className="flex-1">{toast.message}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Dismiss notification"
            className="rounded p-0.5 opacity-60 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Global Overlays */}
      <AssistantDrawer />
      <QuickSearchModal />
      <SetupWorkspaceModal />
    </div>
  );
};
