import React, { useEffect, useState } from 'react';
import { Building2, Landmark, Plus, X } from 'lucide-react';
import { createClient } from '../api/clients';
import { createAccount } from '../api/statements';
import { useRole } from '../context/RoleContext';
import { AccountType, RelationshipTier, SupportedCurrency } from '../types';
import { SUPPORTED_CURRENCIES } from '../utils/format';
import { ErrorBanner } from './FeedbackStates';

const ACCOUNT_TYPES: Array<{ value: AccountType; label: string }> = [
  { value: 'CURRENT', label: 'Current Account' },
  { value: 'OD_CC', label: 'Overdraft / Cash Credit (OD/CC)' },
  { value: 'EEFC_FX', label: 'EEFC / Multi-Currency FX' },
  { value: 'SAVINGS', label: 'Business Savings' },
];

const RELATIONSHIP_TIERS: Array<{ value: RelationshipTier; label: string }> = [
  { value: 'EMERGING_MSME', label: 'Emerging MSME' },
  { value: 'GROWTH_MSME', label: 'Growth MSME' },
  { value: 'MID_CORPORATE', label: 'Mid-Corporate' },
];

export const SetupWorkspaceModal: React.FC = () => {
  const {
    setupModalOpen,
    setupModalMode,
    closeSetupModal,
    clients,
    clientId,
    refreshClients,
    setClientId,
    bumpWorkspaceVersion,
  } = useRole();

  const [tab, setTab] = useState<'org' | 'account'>(setupModalMode);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Section 1: Create Organization + First Bank Account
  const [businessName, setBusinessName] = useState('');
  const [industry, setIndustry] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [fiscalYearStart, setFiscalYearStart] = useState<'04-01' | '01-01'>('04-01');
  const [annualTurnover, setAnnualTurnover] = useState('');
  const [baseCurrency, setBaseCurrency] = useState<SupportedCurrency>('INR');
  const [relationshipTier, setRelationshipTier] = useState<RelationshipTier>('GROWTH_MSME');
  const [includeInitialAccount, setIncludeInitialAccount] = useState(true);

  const [initBankName, setInitBankName] = useState('');
  const [initAccountMasked, setInitAccountMasked] = useState('');
  const [initAccountType, setInitAccountType] = useState<AccountType>('CURRENT');
  const [initCurrency, setInitCurrency] = useState<SupportedCurrency>('INR');
  const [initBalance, setInitBalance] = useState('0');
  const [initOdLimit, setInitOdLimit] = useState('0');
  const [initIfscSwift, setInitIfscSwift] = useState('');

  // Section 2: Add Bank / FX Account to Existing Organization
  const [targetClientId, setTargetClientId] = useState(clientId);
  const [accBankName, setAccBankName] = useState('');
  const [accNumberMasked, setAccNumberMasked] = useState('');
  const [accType, setAccType] = useState<AccountType>('CURRENT');
  const [accCurrency, setAccCurrency] = useState<SupportedCurrency>('INR');
  const [accBalance, setAccBalance] = useState('0');
  const [accOdLimit, setAccOdLimit] = useState('0');
  const [accIfscSwift, setAccIfscSwift] = useState('');
  const [accIsPrimary, setAccIsPrimary] = useState(false);

  useEffect(() => {
    if (!setupModalOpen) return;
    setTab(setupModalMode === 'account' && clients.length > 0 ? 'account' : 'org');
    setTargetClientId(clientId || clients[0]?.client_id || '');
    setError(null);
  }, [setupModalOpen, setupModalMode, clientId, clients]);

  useEffect(() => {
    if (!setupModalOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSetupModal();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [setupModalOpen, closeSetupModal]);

  if (!setupModalOpen) return null;

  const resetOrgForm = () => {
    setBusinessName('');
    setIndustry('');
    setGstin('');
    setAnnualTurnover('');
    setBaseCurrency('INR');
    setRelationshipTier('GROWTH_MSME');
    setIncludeInitialAccount(true);
    setInitBankName('');
    setInitAccountMasked('');
    setInitAccountType('CURRENT');
    setInitCurrency('INR');
    setInitBalance('0');
    setInitOdLimit('0');
    setInitIfscSwift('');
  };

  const resetAccountForm = () => {
    setAccBankName('');
    setAccNumberMasked('');
    setAccType('CURRENT');
    setAccCurrency('INR');
    setAccBalance('0');
    setAccOdLimit('0');
    setAccIfscSwift('');
    setAccIsPrimary(false);
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim() || !industry.trim()) {
      setError(new Error('Business name and industry are required.'));
      return;
    }
    if (includeInitialAccount && (!initBankName.trim() || !initAccountMasked.trim())) {
      setError(
        new Error('Initial bank name and masked account number are required when adding an account.'),
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await createClient({
        business_name: businessName.trim(),
        industry: industry.trim(),
        gstin: gstin.trim() || null,
        pan: pan.trim() || null,
        fiscal_year_start: fiscalYearStart,
        annual_turnover_inr: Math.max(0, parseFloat(annualTurnover) || 0),
        base_currency: baseCurrency,
        relationship_tier: relationshipTier,
        initial_account: includeInitialAccount
          ? {
              bank_name: initBankName.trim(),
              account_number_masked: initAccountMasked.trim(),
              account_type: initAccountType,
              currency: initCurrency,
              current_balance: parseFloat(initBalance) || 0,
              od_limit: Math.max(0, parseFloat(initOdLimit) || 0),
              ifsc_or_swift: initIfscSwift.trim() || null,
            }
          : undefined,
      });

      await refreshClients(created.client_id);
      setClientId(created.client_id);
      bumpWorkspaceVersion();
      resetOrgForm();
      closeSetupModal();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedClientId = targetClientId || clientId;
    if (!resolvedClientId) {
      setError(new Error('Please select or create an organization first.'));
      return;
    }
    if (!accBankName.trim() || !accNumberMasked.trim()) {
      setError(new Error('Bank name and masked account number are required.'));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await createAccount({
        client_id: resolvedClientId,
        bank_name: accBankName.trim(),
        account_number_masked: accNumberMasked.trim(),
        account_type: accType,
        currency: accCurrency,
        current_balance: parseFloat(accBalance) || 0,
        od_limit: Math.max(0, parseFloat(accOdLimit) || 0),
        ifsc_or_swift: accIfscSwift.trim() || null,
        is_primary: accIsPrimary,
      });

      setClientId(resolvedClientId);
      await refreshClients(resolvedClientId);
      bumpWorkspaceVersion();
      resetAccountForm();
      closeSetupModal();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 py-6 backdrop-blur-[1px]"
      onClick={closeSetupModal}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Workspace & Account Setup"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-[#081B4B] px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15">
              <Building2 className="h-4 w-4 text-indigo-200" />
            </span>
            <div>
              <h2 className="text-sm font-semibold">Workspace & Bank Account Setup</h2>
              <p className="text-[11px] text-slate-300">
                Configure a real MSME organization or link additional bank & multi-currency FX accounts
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeSetupModal}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Close setup modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Section Mode Switcher */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="inline-flex rounded-full border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => {
                setTab('org');
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                tab === 'org'
                  ? 'bg-[#5B4CE2] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              1. Create Organization + First Account
            </button>
            <button
              type="button"
              disabled={clients.length === 0}
              onClick={() => {
                setTab('account');
                setError(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                tab === 'account'
                  ? 'bg-[#5B4CE2] text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Landmark className="h-3.5 w-3.5" />
              2. Add Bank / FX Account
            </button>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {error !== null && <ErrorBanner error={error} className="mb-4" />}

          {tab === 'org' ? (
            <form onSubmit={handleCreateOrg} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 sm:col-span-2">
                  <span className="font-medium text-slate-700">Legal Business Name *</span>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Enter organization name (e.g., Horizon Precision Pvt Ltd)"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Industry Sector *</span>
                  <input
                    type="text"
                    required
                    value={industry}
                    onChange={(e) => setIndustry(e.target.value)}
                    placeholder="e.g., Manufacturing, Exports, SaaS"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">GSTIN / Tax ID</span>
                  <input
                    type="text"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="e.g., 27AABCD1234E1Z5"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">PAN (Optional)</span>
                  <input
                    type="text"
                    maxLength={10}
                    value={pan}
                    onChange={(e) => setPan(e.target.value.toUpperCase())}
                    placeholder="e.g., AABCD1234E"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Fiscal Year Start</span>
                  <select
                    value={fiscalYearStart}
                    onChange={(e) => setFiscalYearStart(e.target.value as '04-01' | '01-01')}
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                  >
                    <option value="04-01">04-01 (Apr–Mar India FY)</option>
                    <option value="01-01">01-01 (Jan–Dec Calendar)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Annual Turnover (INR)</span>
                  <input
                    type="number"
                    min="0"
                    step="10000"
                    value={annualTurnover}
                    onChange={(e) => setAnnualTurnover(e.target.value)}
                    placeholder="e.g., 50000000"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums focus:border-[#5B4CE2] focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">Base CCY</span>
                    <select
                      value={baseCurrency}
                      onChange={(e) => setBaseCurrency(e.target.value as SupportedCurrency)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 font-mono text-xs text-slate-900"
                    >
                      {SUPPORTED_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-slate-700">MSME Tier</span>
                    <select
                      value={relationshipTier}
                      onChange={(e) => setRelationshipTier(e.target.value as RelationshipTier)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900"
                    >
                      {RELATIONSHIP_TIERS.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {/* Initial Bank Account Card */}
              <div className="rounded-2xl border border-indigo-100 bg-indigo-50/35 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Landmark className="h-4 w-4 text-[#5B4CE2]" />
                    <span className="font-semibold text-slate-900">
                      Initial Bank / FX Account
                    </span>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={includeInitialAccount}
                      onChange={(e) => setIncludeInitialAccount(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#5B4CE2]"
                    />
                    Configure Primary Account Now
                  </label>
                </div>

                {includeInitialAccount && (
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Bank Name *</span>
                      <input
                        type="text"
                        required={includeInitialAccount}
                        value={initBankName}
                        onChange={(e) => setInitBankName(e.target.value)}
                        placeholder="e.g., HDFC Bank, ICICI Bank, SBI"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Account Number (Masked) *</span>
                      <input
                        type="text"
                        required={includeInitialAccount}
                        value={initAccountMasked}
                        onChange={(e) => setInitAccountMasked(e.target.value)}
                        placeholder="e.g., XXXX-4821"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Account Type</span>
                      <select
                        value={initAccountType}
                        onChange={(e) => setInitAccountType(e.target.value as AccountType)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                      >
                        {ACCOUNT_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Account Currency</span>
                      <select
                        value={initCurrency}
                        onChange={(e) => setInitCurrency(e.target.value as SupportedCurrency)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                      >
                        {SUPPORTED_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">Opening / Current Balance</span>
                      <input
                        type="number"
                        step="0.01"
                        value={initBalance}
                        onChange={(e) => setInitBalance(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="font-medium text-slate-700">OD / CC Sanctioned Limit</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={initOdLimit}
                        onChange={(e) => setInitOdLimit(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                      />
                    </label>

                    <label className="space-y-1 sm:col-span-2">
                      <span className="font-medium text-slate-700">IFSC / SWIFT Code</span>
                      <input
                        type="text"
                        value={initIfscSwift}
                        onChange={(e) => setInitIfscSwift(e.target.value.toUpperCase())}
                        placeholder="Optional IFSC or SWIFT BIC (e.g., HDFC0000123)"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={closeSetupModal}
                  className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-5 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {submitting ? 'Creating Organization...' : 'Create Organization & Activate'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleCreateAccount} className="space-y-4">
              <label className="block space-y-1">
                <span className="font-medium text-slate-700">Target Organization *</span>
                <select
                  value={targetClientId}
                  onChange={(e) => setTargetClientId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900"
                >
                  {clients.map((c) => (
                    <option key={c.client_id} value={c.client_id}>
                      {c.business_name} ({c.client_id})
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Bank / Institution Name *</span>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={accBankName}
                    onChange={(e) => setAccBankName(e.target.value)}
                    placeholder="e.g., ICICI Bank, Citibank EEFC"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Account Number (Masked) *</span>
                  <input
                    type="text"
                    required
                    value={accNumberMasked}
                    onChange={(e) => setAccNumberMasked(e.target.value)}
                    placeholder="e.g., XXXX-9104"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Account Type</span>
                  <select
                    value={accType}
                    onChange={(e) => setAccType(e.target.value as AccountType)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Account Currency</span>
                  <select
                    value={accCurrency}
                    onChange={(e) => setAccCurrency(e.target.value as SupportedCurrency)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Current Balance</span>
                  <input
                    type="number"
                    step="0.01"
                    value={accBalance}
                    onChange={(e) => setAccBalance(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">OD / CC Sanctioned Limit</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={accOdLimit}
                    onChange={(e) => setAccOdLimit(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-medium text-slate-700">IFSC / SWIFT Code</span>
                  <input
                    type="text"
                    value={accIfscSwift}
                    onChange={(e) => setAccIfscSwift(e.target.value.toUpperCase())}
                    placeholder="Optional IFSC / SWIFT"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900"
                  />
                </label>

                <div className="flex items-end pb-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={accIsPrimary}
                      onChange={(e) => setAccIsPrimary(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#5B4CE2]"
                    />
                    Mark as Primary Operating Account
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={closeSetupModal}
                  className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-5 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {submitting ? 'Linking Account...' : 'Add Bank / FX Account'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
