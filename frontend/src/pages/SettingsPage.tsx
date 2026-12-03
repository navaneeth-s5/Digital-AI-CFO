import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Edit3,
  Landmark,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { updateCurrentUser } from '../api/auth';
import { updateClient } from '../api/clients';
import { factoryResetWorkspace, setPeriodLock } from '../api/governance';
import { createAccount, deleteAccount, getAccounts, updateAccount } from '../api/statements';
import { useRole } from '../context/RoleContext';
import { AccountRecord, AccountType, SupportedCurrency } from '../types';

type SettingsTab = 'general' | 'profile' | 'cfo';

const CURRENCIES: SupportedCurrency[] = ['INR', 'USD', 'EUR', 'GBP', 'SGD', 'HKD', 'THB', 'PHP'];
const ACCOUNT_TYPES: AccountType[] = ['CURRENT', 'OD_CC', 'EEFC_FX', 'SAVINGS'];

export const SettingsPage: React.FC = () => {
  const { user, activeClient, clientId, refreshClients, showToast, logout } = useRole();

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');

  // General Settings state
  const [businessName, setBusinessName] = useState('');
  const [industry, setIndustry] = useState('');
  const [baseCurrency, setBaseCurrency] = useState<SupportedCurrency>('INR');
  const [annualTurnover, setAnnualTurnover] = useState('');
  const [savingGeneral, setSavingGeneral] = useState(false);

  // Factory Reset state
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);

  // Profile Settings state
  const [fullName, setFullName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // CFO Settings state
  const [fiscalYearStart, setFiscalYearStart] = useState('04-01');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [savingCfo, setSavingCfo] = useState(false);

  // Period Lock state
  const [periodLockDate, setPeriodLockDate] = useState('');
  const [savingLock, setSavingLock] = useState(false);

  // Connected Bank Accounts state
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editBalance, setEditBalance] = useState('');
  const [editOdLimit, setEditOdLimit] = useState('');
  const [savingAccountId, setSavingAccountId] = useState<string | null>(null);

  // Add Account modal/inline state
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [newBankName, setNewBankName] = useState('');
  const [newAccountMasked, setNewAccountMasked] = useState('');
  const [newAccountType, setNewAccountType] = useState<AccountType>('CURRENT');
  const [newAccountCurrency, setNewAccountCurrency] = useState<SupportedCurrency>('INR');
  const [newAccountBalance, setNewAccountBalance] = useState('0');
  const [newAccountOdLimit, setNewAccountOdLimit] = useState('0');
  const [creatingAccount, setCreatingAccount] = useState(false);

  useEffect(() => {
    if (activeClient) {
      setBusinessName(activeClient.business_name || '');
      setIndustry(activeClient.industry || '');
      setBaseCurrency(activeClient.base_currency || 'INR');
      setAnnualTurnover(String(activeClient.annual_turnover_inr ?? 0));
      setFiscalYearStart(activeClient.fiscal_year_start || '04-01');
      setGstin(activeClient.gstin || '');
      setPan(activeClient.pan || '');
      setPeriodLockDate(activeClient.period_lock_date || '');
    }
  }, [activeClient]);

  useEffect(() => {
    if (user) {
      setFullName(user.full_name || '');
    }
  }, [user]);

  const loadAccounts = async () => {
    if (!clientId) return;
    setLoadingAccounts(true);
    try {
      const list = await getAccounts(clientId);
      setAccounts(list);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load bank accounts', 'error');
    } finally {
      setLoadingAccounts(false);
    }
  };

  useEffect(() => {
    void loadAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId]);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId) {
      showToast('No active organization selected.', 'error');
      return;
    }
    setSavingGeneral(true);
    try {
      await updateClient(clientId, {
        business_name: businessName.trim(),
        industry: industry.trim(),
        base_currency: baseCurrency,
        annual_turnover_inr: Number(annualTurnover) || 0,
      });
      await refreshClients(clientId);
      showToast('Organization settings updated.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update organization', 'error');
    } finally {
      setSavingGeneral(false);
    }
  };

  const handleFactoryReset = async () => {
    if (resetConfirmText !== 'RESET') {
      showToast('Type RESET to confirm workspace factory reset.', 'error');
      return;
    }
    setResetting(true);
    try {
      await factoryResetWorkspace({ confirm: true, clear_fx_cache: false });
      setResetConfirmText('');
      await refreshClients();
      showToast('Workspace factory reset completed.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Factory reset failed', 'error');
    } finally {
      setResetting(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      showToast('Full name cannot be empty.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await updateCurrentUser({ full_name: fullName.trim() });
      showToast('Profile updated successfully.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveCfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId) {
      showToast('No active organization selected.', 'error');
      return;
    }
    setSavingCfo(true);
    try {
      await updateClient(clientId, {
        fiscal_year_start: fiscalYearStart,
        gstin: gstin.trim() || null,
        pan: pan.trim() || null,
      });
      await refreshClients(clientId);
      showToast('CFO tax & fiscal settings saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save CFO settings', 'error');
    } finally {
      setSavingCfo(false);
    }
  };

  const handleSavePeriodLock = async (lockDate: string | null) => {
    if (!clientId) return;
    setSavingLock(true);
    try {
      const res = await setPeriodLock(clientId, lockDate);
      setPeriodLockDate(res.period_lock_date || '');
      await refreshClients(clientId);
      showToast(
        res.period_lock_date
          ? `Accounting period locked through ${res.period_lock_date}.`
          : 'Accounting period lock cleared.',
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update period lock', 'error');
    } finally {
      setSavingLock(false);
    }
  };

  const startEditAccount = (acc: AccountRecord) => {
    setEditingAccountId(acc.id);
    setEditBalance(String(acc.current_balance));
    setEditOdLimit(String(acc.od_limit));
  };

  const handleSaveAccount = async (accountId: string) => {
    setSavingAccountId(accountId);
    try {
      await updateAccount(accountId, {
        current_balance: Number(editBalance) || 0,
        od_limit: Number(editOdLimit) || 0,
      });
      setEditingAccountId(null);
      await loadAccounts();
      showToast('Bank account balance & OD limit updated.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update account', 'error');
    } finally {
      setSavingAccountId(null);
    }
  };

  const handleDeleteAccount = async (accountId: string, bankName: string) => {
    try {
      await deleteAccount(accountId);
      await loadAccounts();
      showToast(`Removed ${bankName} account.`, 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete account', 'error');
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId) return;
    if (!newBankName.trim() || !newAccountMasked.trim()) {
      showToast('Bank name and masked account number are required.', 'error');
      return;
    }
    setCreatingAccount(true);
    try {
      await createAccount({
        client_id: clientId,
        bank_name: newBankName.trim(),
        account_number_masked: newAccountMasked.trim(),
        account_type: newAccountType,
        currency: newAccountCurrency,
        current_balance: Number(newAccountBalance) || 0,
        od_limit: Number(newAccountOdLimit) || 0,
      });
      setShowAddAccount(false);
      setNewBankName('');
      setNewAccountMasked('');
      setNewAccountBalance('0');
      setNewAccountOdLimit('0');
      await loadAccounts();
      showToast('Bank account connected.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add account', 'error');
    } finally {
      setCreatingAccount(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <Settings className="h-5 w-5 text-[#5B4CE2]" />
            Workspace &amp; CFO Settings
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Manage organization profile, user preferences, bank accounts, and fiscal controls.
          </p>
        </div>
      </div>

      {/* 3-Tab Navigation */}
      <div className="flex gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
        <button
          type="button"
          onClick={() => setActiveTab('general')}
          className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'general'
              ? 'bg-[#5B4CE2] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Building2 className="h-4 w-4" />
          General Settings
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('profile')}
          className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'profile'
              ? 'bg-[#5B4CE2] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <User className="h-4 w-4" />
          Profile Settings
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('cfo')}
          className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            activeTab === 'cfo'
              ? 'bg-[#5B4CE2] text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Shield className="h-4 w-4" />
          CFO Settings
        </button>
      </div>

      {/* TAB 1: GENERAL SETTINGS */}
      {activeTab === 'general' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveGeneral}
            className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Organization Details</h2>
                <p className="text-xs text-slate-500">
                  Core entity metadata used across dashboards, FX studio, and AI reports.
                </p>
              </div>
              <button
                type="submit"
                disabled={savingGeneral || !clientId}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4B3CD0] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingGeneral ? 'Saving...' : 'Save Changes'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Business Name
                </label>
                <input
                  type="text"
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Industry
                </label>
                <input
                  type="text"
                  value={industry}
                  onChange={(e) => setIndustry(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Base Currency
                </label>
                <select
                  value={baseCurrency}
                  onChange={(e) => setBaseCurrency(e.target.value as SupportedCurrency)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Annual Turnover (INR)
                </label>
                <input
                  type="number"
                  min={0}
                  value={annualTurnover}
                  onChange={(e) => setAnnualTurnover(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs tabular-nums text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                />
              </div>
            </div>
          </form>

          {/* Factory Reset Workspace Card */}
          <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-6 shadow-sm">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-1">
                <h2 className="flex items-center gap-2 text-sm font-bold text-rose-800">
                  <AlertTriangle className="h-4 w-4 text-rose-600" />
                  Factory Reset Workspace
                </h2>
                <p className="text-xs text-rose-700/80">
                  Clears all staged statements, transactions, invoices, and resets the demo
                  workspace to its clean initial state. This action cannot be undone.
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:w-64">
                <input
                  type="text"
                  placeholder='Type "RESET" to confirm'
                  value={resetConfirmText}
                  onChange={(e) => setResetConfirmText(e.target.value)}
                  className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-rose-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={resetting || resetConfirmText !== 'RESET'}
                  onClick={handleFactoryReset}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-700 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
                  {resetting ? 'Resetting...' : 'Factory Reset Workspace'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PROFILE SETTINGS */}
      {activeTab === 'profile' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveProfile}
            className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">User Profile</h2>
                <p className="text-xs text-slate-500">
                  Update your display name or review your authenticated role.
                </p>
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4B3CD0] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingProfile ? 'Saving...' : 'Update Profile'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Full Name
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
                <input
                  type="email"
                  value={user?.email || ''}
                  disabled
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Role</label>
                <input
                  type="text"
                  value={user?.role || ''}
                  disabled
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600"
                />
              </div>
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
              <p className="text-xs text-slate-500">
                Sign out of your current session on this device.
              </p>
              <button
                type="button"
                onClick={() => void logout()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-rose-600 shadow-sm transition hover:bg-rose-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: CFO SETTINGS */}
      {activeTab === 'cfo' && (
        <div className="space-y-6">
          {/* Fiscal Year, GSTIN, PAN */}
          <form
            onSubmit={handleSaveCfo}
            className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Fiscal &amp; Tax Identifiers</h2>
                <p className="text-xs text-slate-500">
                  Configure fiscal calendar and statutory tax identifiers.
                </p>
              </div>
              <button
                type="submit"
                disabled={savingCfo || !clientId}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4B3CD0] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {savingCfo ? 'Saving...' : 'Save Fiscal Settings'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Fiscal Year Start
                </label>
                <select
                  value={fiscalYearStart}
                  onChange={(e) => setFiscalYearStart(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                >
                  <option value="04-01">04-01 (India Apr–Mar)</option>
                  <option value="01-01">01-01 (Calendar Jan–Dec)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">GSTIN</label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="27AABCU9603R1ZM"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs uppercase text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">PAN</label>
                <input
                  type="text"
                  value={pan}
                  onChange={(e) => setPan(e.target.value.toUpperCase())}
                  placeholder="AABCU9603R"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs uppercase text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                />
              </div>
            </div>
          </form>

          {/* Connected Bank Accounts */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Landmark className="h-4 w-4 text-[#5B4CE2]" />
                  Connected Bank Accounts
                </h2>
                <p className="text-xs text-slate-500">
                  Manage balances, overdraft limits, or connect new accounts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddAccount((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B4CE2] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#4B3CD0]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Account
              </button>
            </div>

            {showAddAccount && (
              <form
                onSubmit={handleCreateAccount}
                className="mb-4 grid grid-cols-1 gap-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4 sm:grid-cols-3"
              >
                <input
                  type="text"
                  placeholder="Bank Name (e.g. HDFC Bank)"
                  value={newBankName}
                  onChange={(e) => setNewBankName(e.target.value)}
                  required
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                />
                <input
                  type="text"
                  placeholder="Masked No. (e.g. XXXX-4821)"
                  value={newAccountMasked}
                  onChange={(e) => setNewAccountMasked(e.target.value)}
                  required
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                />
                <div className="flex gap-2">
                  <select
                    value={newAccountType}
                    onChange={(e) => setNewAccountType(e.target.value as AccountType)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newAccountCurrency}
                    onChange={(e) => setNewAccountCurrency(e.target.value as SupportedCurrency)}
                    className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                  >
                    {CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="number"
                  placeholder="Current Balance"
                  value={newAccountBalance}
                  onChange={(e) => setNewAccountBalance(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums"
                />
                <input
                  type="number"
                  placeholder="OD Limit"
                  value={newAccountOdLimit}
                  onChange={(e) => setNewAccountOdLimit(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs tabular-nums"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddAccount(false)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingAccount}
                    className="rounded-lg bg-[#5B4CE2] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {creatingAccount ? 'Adding...' : 'Connect'}
                  </button>
                </div>
              </form>
            )}

            {loadingAccounts ? (
              <p className="py-4 text-center text-xs text-slate-500">Loading accounts...</p>
            ) : accounts.length === 0 ? (
              <p className="py-4 text-center text-xs text-slate-500">
                No bank accounts connected yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {accounts.map((acc) => {
                  const isEditing = editingAccountId === acc.id;
                  return (
                    <div
                      key={acc.id}
                      className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900">{acc.bank_name}</span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            {acc.account_type}
                          </span>
                          <span className="text-xs text-slate-500">
                            {acc.account_number_masked}
                          </span>
                        </div>
                        {!isEditing && (
                          <div className="mt-1 flex gap-4 text-xs tabular-nums text-slate-600">
                            <span>
                              Balance:{' '}
                              <strong className="text-slate-900">
                                {acc.currency} {acc.current_balance.toLocaleString('en-IN')}
                              </strong>
                            </span>
                            <span>
                              OD Limit:{' '}
                              <strong className="text-slate-900">
                                {acc.currency} {acc.od_limit.toLocaleString('en-IN')}
                              </strong>
                            </span>
                          </div>
                        )}
                      </div>

                      {isEditing ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            value={editBalance}
                            onChange={(e) => setEditBalance(e.target.value)}
                            aria-label="Current Balance"
                            className="w-28 rounded-lg border border-slate-200 px-2 py-1 text-xs tabular-nums"
                          />
                          <input
                            type="number"
                            value={editOdLimit}
                            onChange={(e) => setEditOdLimit(e.target.value)}
                            aria-label="OD Limit"
                            className="w-28 rounded-lg border border-slate-200 px-2 py-1 text-xs tabular-nums"
                          />
                          <button
                            type="button"
                            disabled={savingAccountId === acc.id}
                            onClick={() => void handleSaveAccount(acc.id)}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingAccountId(null)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startEditAccount(acc)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Edit Balance &amp; OD
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteAccount(acc.id, acc.bank_name)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Accounting Period Lock */}
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Lock className="h-4 w-4 text-[#5B4CE2]" />
                  Accounting Period Lock
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Prevent back-dated transaction edits or statement commits on or before this date.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={periodLockDate}
                  onChange={(e) => setPeriodLockDate(e.target.value)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={savingLock || !clientId}
                  onClick={() => void handleSavePeriodLock(periodLockDate || null)}
                  className="rounded-lg bg-[#5B4CE2] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#4B3CD0] disabled:opacity-50"
                >
                  {savingLock ? 'Saving...' : 'Apply Lock'}
                </button>
                {periodLockDate && (
                  <button
                    type="button"
                    disabled={savingLock || !clientId}
                    onClick={() => void handleSavePeriodLock(null)}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
