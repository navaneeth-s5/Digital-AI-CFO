import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  Download,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { getHealth } from '../api/cockpit';
import {
  createConsent,
  factoryResetWorkspace,
  getAgentRuns,
  getAuditLogs,
  getConsents,
  revokeConsent,
  setPeriodLock,
  updateLlmConfig,
} from '../api/governance';
import { StatusBadge } from '../components/Badge';
import { ErrorBanner, SkeletonCard } from '../components/FeedbackStates';
import { useRole } from '../context/RoleContext';
import {
  ActorRole,
  AgentRunRecord,
  AgentType,
  AuditLogRecord,
  AuditOutcome,
  ConsentRecord,
  ConsentScope,
  HealthResponse,
} from '../types';
import { formatTimestampIST } from '../utils/format';

const AGENT_CARDS_CONFIG: Array<{
  type: AgentType;
  label: string;
  defaultModel: string;
}> = [
  { type: 'INVOICE_OCR', label: 'Document Intelligence', defaultModel: 'Invoice OCR Engine' },
  { type: 'STATEMENT_INGESTION', label: 'Bank Normalizer', defaultModel: 'Universal Parser' },
  { type: 'CASHFLOW_FORECAST', label: 'Cash Forecaster', defaultModel: 'Time-Series Engine' },
  { type: 'FX_PREDICTION', label: 'FX Predictor', defaultModel: 'Quantitative FX Engine' },
  { type: 'RM_BRIEF_GENERATOR', label: 'RM Brief Agent', defaultModel: 'Private AI Engine' },
];

const ALL_SCOPES: ConsentScope[] = [
  'SUMMARY_KPI',
  'CASHFLOW_FORECAST',
  'WORKING_CAPITAL_SIGNAL',
  'FX_EXPOSURE_SUMMARY',
  'RAW_TRANSACTIONS',
  'RAW_INVOICES',
];

export const GovernancePage: React.FC = () => {
  const {
    clientId,
    clientsLoading,
    activeClient,
    actorRole,
    setActorRole,
    refreshClients,
    openSetupModal,
    workspaceVersion,
    bumpWorkspaceVersion,
  } = useRole();

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [consents, setConsents] = useState<ConsentRecord[]>([]);
  const [agentRuns, setAgentRuns] = useState<AgentRunRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  // Consent Create / Revoke state
  const [revokeReasons, setRevokeReasons] = useState<Record<string, string>>({});
  const [showGrantModal, setShowGrantModal] = useState(false);
  const [newScopes, setNewScopes] = useState<ConsentScope[]>([
    'SUMMARY_KPI',
    'CASHFLOW_FORECAST',
    'WORKING_CAPITAL_SIGNAL',
    'FX_EXPOSURE_SUMMARY',
  ]);
  const [newPurpose, setNewPurpose] = useState(
    'Portfolio monitoring and working-capital advisory',
  );
  const [newDuration, setNewDuration] = useState(90);
  const [consentActionMsg, setConsentActionMsg] = useState<string | null>(null);
  const [consentActionErr, setConsentActionErr] = useState<unknown>(null);

  // Factory Reset state
  const [showResetModal, setShowResetModal] = useState(false);
  const [clearFxCache, setClearFxCache] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetSuccessMsg, setResetSuccessMsg] = useState<string | null>(null);
  const [resetError, setResetError] = useState<unknown>(null);

  // Filters
  const [agentFilter, setAgentFilter] = useState<AgentType | ''>('');
  const [expandedRunId, setExpandedRunId] = useState<string | null>(null);
  const [auditRoleFilter, setAuditRoleFilter] = useState<ActorRole | ''>('');

  // Accounting Period Lock state
  const [periodLockInput, setPeriodLockInput] = useState<string>(activeClient?.period_lock_date ?? '');
  const [periodLockSaving, setPeriodLockSaving] = useState(false);
  const [periodLockMsg, setPeriodLockMsg] = useState<string | null>(null);
  const [periodLockErr, setPeriodLockErr] = useState<unknown>(null);

  useEffect(() => {
    setPeriodLockInput(activeClient?.period_lock_date ?? '');
    setPeriodLockMsg(null);
    setPeriodLockErr(null);
  }, [activeClient?.client_id, activeClient?.period_lock_date]);

  const handleSavePeriodLock = async (nextDate: string | null) => {
    if (!clientId) return;
    setPeriodLockSaving(true);
    setPeriodLockMsg(null);
    setPeriodLockErr(null);
    try {
      const res = await setPeriodLock(clientId, nextDate);
      setPeriodLockInput(res.period_lock_date ?? '');
      setPeriodLockMsg(
        res.period_lock_date
          ? `Accounting period locked through ${res.period_lock_date}. Backdated commits and manual entries are blocked.`
          : 'Accounting period lock cleared.',
      );
      await refreshClients();
      bumpWorkspaceVersion();
    } catch (err) {
      setPeriodLockErr(err);
    } finally {
      setPeriodLockSaving(false);
    }
  };
  const [auditOutcomeFilter, setAuditOutcomeFilter] = useState<AuditOutcome | ''>('');

  const loadGovernance = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const hData = await getHealth().catch(() => null);
      if (hData) setHealth(hData);

      if (!clientId) {
        setConsents([]);
        setAgentRuns([]);
        setAuditLogs([]);
        return;
      }

      const [cData, rData, aData] = await Promise.all([
        getConsents(clientId),
        getAgentRuns({ clientId, agentType: agentFilter, limit: 60 }),
        getAuditLogs({
          clientId,
          actorRole: auditRoleFilter,
          outcome: auditOutcomeFilter,
          limit: 100,
        }),
      ]);
      setConsents(cData);
      setAgentRuns(rData);
      setAuditLogs(aData);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [clientId, agentFilter, auditRoleFilter, auditOutcomeFilter, workspaceVersion]);

  useEffect(() => {
    if (clientsLoading && !clientId) return;
    loadGovernance();
  }, [clientsLoading, clientId, loadGovernance]);

  const handleRevoke = async (consentId: string) => {
    setConsentActionErr(null);
    setConsentActionMsg(null);
    try {
      const reason =
        revokeReasons[consentId]?.trim() || 'Revoked by MSME owner in Governance Center';
      const res = await revokeConsent(consentId, reason);
      setConsentActionMsg(
        `Consent ${res.consent.id} REVOKED synchronously (Audit: ${res.audit_log_id}). Bank RM brief access is now blocked.`,
      );
      await loadGovernance();
    } catch (err) {
      setConsentActionErr(err);
    }
  };

  const handleGrantConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId || newScopes.length === 0) return;
    setConsentActionErr(null);
    setConsentActionMsg(null);
    try {
      const res = await createConsent({
        client_id: clientId,
        grantee_role: 'BANK_RM',
        purpose: newPurpose.trim(),
        scopes: newScopes,
        duration_days: newDuration,
      });
      setConsentActionMsg(
        `Granted ACTIVE BANK_RM consent ${res.consent.id} (Audit: ${res.audit_log_id}).`,
      );
      setShowGrantModal(false);
      await loadGovernance();
    } catch (err) {
      setConsentActionErr(err);
    }
  };

  const handleFactoryReset = async () => {
    setResetting(true);
    setResetError(null);
    setResetSuccessMsg(null);
    try {
      await factoryResetWorkspace({
        confirm: true,
        clear_fx_cache: clearFxCache,
      });
      setShowResetModal(false);
      setShowGrantModal(false);
      setConsentActionMsg(null);
      setConsents([]);
      setAgentRuns([]);
      setAuditLogs([]);
      await refreshClients('');
      bumpWorkspaceVersion();
      setResetSuccessMsg(
        'Workspace factory reset complete — restored to clean production state (0 organizations).',
      );
    } catch (err) {
      setResetError(err);
    } finally {
      setResetting(false);
    }
  };

  // Compute 5 Agent Health Card summaries from agentRuns
  const agentHealthStats = useMemo(() => {
    return AGENT_CARDS_CONFIG.map((cfg) => {
      const matching = agentRuns.filter((r) => r.agent_type === cfg.type);
      const count = matching.length;
      const avgLatency =
        count > 0
          ? Math.round(matching.reduce((acc, r) => acc + r.latency_ms, 0) / count)
          : 0;
      const confRuns = matching.filter((r) => r.confidence_score !== null);
      const avgConf =
        confRuns.length > 0
          ? confRuns.reduce((acc, r) => acc + (r.confidence_score ?? 0), 0) / confRuns.length
          : null;
      const pendingReview = matching.filter(
        (r) => r.human_review_status === 'PENDING_REVIEW',
      ).length;
      const latestModel = matching[0]
        ? `${matching[0].model_name} (${matching[0].model_version})`
        : cfg.defaultModel;
      return {
        ...cfg,
        count,
        avgLatency,
        avgConf,
        pendingReview,
        latestModel,
      };
    });
  }, [agentRuns]);

  const exportAuditJson = () => {
    const blob = new Blob([JSON.stringify(auditLogs, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sme_cfo_audit_${clientId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportAuditCsv = () => {
    const headers = [
      'id',
      'created_at',
      'client_id',
      'actor_id',
      'actor_role',
      'action',
      'resource_type',
      'resource_id',
      'consent_id',
      'outcome',
    ];
    const lines = [
      headers.join(','),
      ...auditLogs.map((log) =>
        headers
          .map((h) => `"${String(log[h as keyof AuditLogRecord] ?? '').replace(/"/g, '""')}"`)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sme_cfo_audit_${clientId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Local Ollama & Runtime Health Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-card">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#081B4B] text-white">
            <Cpu className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Agentic Governance, Consent & Audit Control Center
            </h2>
            <p className="text-xs text-slate-500">
              Model telemetry, synchronous consent toggles, and append-only SHA-256 governance audit trail
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={health?.llm_provider?.available === false ? 'amber' : 'emerald'}>
            <Bot className="h-3.5 w-3.5" />
            {health?.llm_provider?.available === false
              ? 'Deterministic Financial Engine'
              : 'Private AI Engine • Active'}
          </StatusBadge>
          {health && (
            <StatusBadge tone="indigo">
              Quantitative FX Engine • Live ECB Feed
            </StatusBadge>
          )}
          {(actorRole === 'MSME_OWNER' || actorRole === 'AUDITOR') && health?.llm_provider && (
            <button
              type="button"
              onClick={async () => {
                const next = !health.llm_provider?.available;
                try {
                  const res = await updateLlmConfig(next);
                  setHealth((prev) =>
                    prev ? { ...prev, llm_provider: res.llm_provider } : prev,
                  );
                } catch (err) {
                  setError(err);
                }
              }}
              className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              {health.llm_provider.available ? 'Disable AI Narratives' : 'Enable AI Narratives'}
            </button>
          )}
          <button
            type="button"
            onClick={loadGovernance}
            className="rounded-xl border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
            aria-label="Refresh governance"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error !== null && <ErrorBanner error={error} onRetry={loadGovernance} />}

      {resetSuccessMsg && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-xs font-medium text-emerald-900">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {resetSuccessMsg}
          </span>
          <button
            type="button"
            onClick={() => openSetupModal('org')}
            className="rounded-full bg-[#5B4CE2] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#4F46E5]"
          >
            + Setup New Organization
          </button>
        </div>
      )}

      {/* 5 AI Agent Health Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {agentHealthStats.map((agent) => (
          <div
            key={agent.type}
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-card"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">{agent.label}</span>
              <StatusBadge tone="emerald">Active</StatusBadge>
            </div>
            <div className="mt-2 truncate font-mono text-[11px] font-medium text-[#4F46E5]">
              {agent.latestModel}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5 text-[11px] tabular-nums">
              <div>
                <div className="text-slate-400">Runs / Latency</div>
                <div className="font-mono font-bold text-slate-800">
                  {agent.count} • {agent.avgLatency}ms
                </div>
              </div>
              <div>
                <div className="text-slate-400">Calibration</div>
                <div className="font-mono font-bold text-slate-800">
                  {agent.avgConf !== null
                    ? `${(agent.avgConf > 1 ? agent.avgConf : agent.avgConf * 100).toFixed(1)}%`
                    : 'Deterministic'}
                </div>
              </div>
            </div>
            {agent.pendingReview > 0 && (
              <div className="mt-2 text-[10px] font-semibold text-amber-700">
                {agent.pendingReview} pending human review
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Accounting Period Lock Control Card (MSME_OWNER) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-[#5B4CE2]" />
              <h3 className="text-base font-semibold text-slate-900">
                Accounting Period Lock
              </h3>
              <StatusBadge tone={activeClient?.period_lock_date ? 'amber' : 'slate'}>
                {activeClient?.period_lock_date
                  ? `Locked ≤ ${activeClient.period_lock_date}`
                  : 'Unlocked'}
              </StatusBadge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Block backdated bank statement commits or manual ledger entries on or before the lock date.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={periodLockInput}
              onChange={(e) => setPeriodLockInput(e.target.value)}
              disabled={actorRole !== 'MSME_OWNER' || !clientId || periodLockSaving}
              className="rounded-xl border border-slate-200 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-[#5B4CE2] focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
            />
            <button
              type="button"
              disabled={
                actorRole !== 'MSME_OWNER' ||
                !clientId ||
                !periodLockInput ||
                periodLockSaving
              }
              onClick={() => handleSavePeriodLock(periodLockInput)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {periodLockSaving ? 'Saving…' : 'Set Lock'}
            </button>
            {activeClient?.period_lock_date && (
              <button
                type="button"
                disabled={actorRole !== 'MSME_OWNER' || !clientId || periodLockSaving}
                onClick={() => handleSavePeriodLock(null)}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Clear Lock
              </button>
            )}
          </div>
        </div>

        {periodLockMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{periodLockMsg}</span>
          </div>
        )}
        {periodLockErr !== null && (
          <div className="mt-3">
            <ErrorBanner error={periodLockErr} />
          </div>
        )}
      </div>

      {/* Interactive Consent Manager (MSME_OWNER Controlled) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#5B4CE2]" />
              <h3 className="text-base font-semibold text-slate-900">
                Customer Consent & Purpose-Limitation Controls
              </h3>
              <StatusBadge tone={actorRole === 'MSME_OWNER' ? 'emerald' : 'amber'}>
                {actorRole === 'MSME_OWNER'
                  ? 'MSME_OWNER Authorized'
                  : `${actorRole} (Grant/Revoke Requires MSME_OWNER)`}
              </StatusBadge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Revoking Bank RM consent takes effect synchronously — any subsequent RM brief request returns HTTP 403 CONSENT_REVOKED.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {actorRole !== 'MSME_OWNER' && (
              <button
                type="button"
                onClick={() => setActorRole('MSME_OWNER')}
                className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                Switch to MSME_OWNER
              </button>
            )}
            <button
              type="button"
              disabled={!clientId}
              onClick={() => setShowGrantModal((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#5B4CE2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4F46E5] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Grant RM Consent
            </button>
          </div>
        </div>

        {consentActionMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {consentActionMsg}
          </div>
        )}
        {consentActionErr !== null && (
          <ErrorBanner error={consentActionErr} className="mt-3" />
        )}

        {/* Grant Consent Form */}
        {showGrantModal && clientId && (
          <form
            onSubmit={handleGrantConsent}
            className="mt-4 space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 text-xs"
          >
            <div className="font-semibold text-slate-900">
              New Granular Bank RM Consent Grant ({activeClient?.business_name || clientId})
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-slate-700">Purpose Limitation</span>
                <input
                  type="text"
                  value={newPurpose}
                  onChange={(e) => setNewPurpose(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                  required
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-slate-700">Duration (Days)</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={newDuration}
                  onChange={(e) => setNewDuration(Number(e.target.value) || 90)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
                />
              </label>
            </div>
            <div>
              <div className="mb-1.5 font-medium text-slate-700">Permitted Scopes:</div>
              <div className="flex flex-wrap gap-2">
                {ALL_SCOPES.map((sc) => {
                  const checked = newScopes.includes(sc);
                  return (
                    <label
                      key={sc}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-semibold ${
                        checked
                          ? 'border-[#5B4CE2] bg-white text-[#4338CA]'
                          : 'border-slate-200 bg-slate-100 text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setNewScopes((prev) =>
                            e.target.checked
                              ? [...prev, sc]
                              : prev.filter((item) => item !== sc),
                          )
                        }
                        className="h-3 w-3 accent-[#5B4CE2]"
                      />
                      {sc}
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowGrantModal(false)}
                className="rounded-full border border-slate-200 bg-white px-4 py-1.5 font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-full bg-[#5B4CE2] px-4 py-1.5 font-semibold text-white hover:bg-[#4F46E5]"
              >
                Confirm Consent Grant
              </button>
            </div>
          </form>
        )}

        {/* Active & Historical Consents List */}
        {loading ? (
          <SkeletonCard className="mt-4 h-40" />
        ) : (
          <div className="mt-4 space-y-3">
            {consents.map((c) => (
              <div
                key={c.id}
                className={`rounded-2xl border p-4 text-xs ${
                  c.status === 'ACTIVE'
                    ? 'border-emerald-200 bg-emerald-50/30'
                    : 'border-slate-200 bg-slate-50/70'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge tone={c.status === 'ACTIVE' ? 'emerald' : 'rose'}>
                      {c.status === 'ACTIVE' ? (
                        <ShieldCheck className="h-3 w-3" />
                      ) : (
                        <Lock className="h-3 w-3" />
                      )}
                      {c.status}
                    </StatusBadge>
                    <span className="font-mono font-bold text-slate-900">{c.grantee_role}</span>
                    <span className="font-mono text-[11px] text-slate-500">ID: {c.id}</span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500">
                    Granted: {formatTimestampIST(c.granted_at)} • Expires:{' '}
                    {formatTimestampIST(c.expires_at)}
                  </div>
                </div>

                <div className="mt-2 font-medium text-slate-800">Purpose: {c.purpose}</div>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {c.scopes.map((sc) => (
                    <span
                      key={sc}
                      className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700"
                    >
                      {sc}
                    </span>
                  ))}
                </div>

                {c.status === 'ACTIVE' && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-emerald-200/60 pt-3">
                    <input
                      type="text"
                      value={revokeReasons[c.id] || ''}
                      onChange={(e) =>
                        setRevokeReasons((prev) => ({ ...prev, [c.id]: e.target.value }))
                      }
                      placeholder="Optional revocation reason..."
                      className="flex-1 min-w-[200px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleRevoke(c.id)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Revoke Consent
                    </button>
                  </div>
                )}

                {c.status === 'REVOKED' && c.revoked_at && (
                  <div className="mt-2 font-mono text-[11px] text-rose-700">
                    Revoked at {formatTimestampIST(c.revoked_at)} — {c.revocation_reason}
                  </div>
                )}
              </div>
            ))}
            {consents.length === 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                <span>
                  {!clientId
                    ? 'No organization configured yet. Setup an organization first to grant and manage Bank RM consents.'
                    : `No consent records found for ${activeClient?.business_name || clientId}. Click "+ Grant RM Consent" to create one.`}
                </span>
                {!clientId && (
                  <button
                    type="button"
                    onClick={() => openSetupModal('org')}
                    className="rounded-full bg-[#5B4CE2] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#4F46E5]"
                  >
                    + Setup Organization
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Agent Runs Explainability Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#5B4CE2]" />
            <h3 className="text-sm font-semibold text-slate-900">
              AI Agent Runs & Model Explainability ({agentRuns.length})
            </h3>
          </div>
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value as AgentType | '')}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
          >
            <option value="">All Agent Types</option>
            <option value="CASHFLOW_FORECAST">CASHFLOW_FORECAST</option>
            <option value="FX_PREDICTION">FX_PREDICTION</option>
            <option value="INVOICE_OCR">INVOICE_OCR</option>
            <option value="STATEMENT_INGESTION">STATEMENT_INGESTION</option>
            <option value="BUSINESS_INSIGHTS">BUSINESS_INSIGHTS</option>
            <option value="WC_GAP_ADVISOR">WC_GAP_ADVISOR</option>
            <option value="RM_BRIEF_GENERATOR">RM_BRIEF_GENERATOR</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Timestamp (IST)</th>
                <th className="px-4 py-3">Agent Type</th>
                <th className="px-4 py-3">Model / Engine</th>
                <th className="px-4 py-3 text-right">Confidence</th>
                <th className="px-4 py-3 text-right">Latency</th>
                <th className="px-4 py-3">Explanation</th>
                <th className="px-4 py-3 text-right">Trace</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {agentRuns.map((run) => {
                const isExp = expandedRunId === run.id;
                return (
                  <React.Fragment key={run.id}>
                    <tr className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-500 tabular-nums">
                        {formatTimestampIST(run.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone="indigo">{run.agent_type}</StatusBadge>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] font-semibold text-slate-800">
                        {run.model_name}{' '}
                        <span className="text-slate-400">({run.model_version})</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                        {run.confidence_score !== null
                          ? `${(run.confidence_score > 1 ? run.confidence_score : run.confidence_score * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600 tabular-nums">
                        {run.latency_ms} ms
                      </td>
                      <td className="max-w-md truncate px-4 py-3 text-slate-700">
                        {run.explanation}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setExpandedRunId(isExp ? null : run.id)}
                          className="text-[11px] font-semibold text-[#5B4CE2] hover:underline"
                        >
                          {isExp ? 'Hide' : 'Inspect'}
                        </button>
                      </td>
                    </tr>
                    {isExp && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={7} className="px-5 py-3">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            <div>
                              <div className="font-semibold text-slate-700">Input Summary</div>
                              <pre className="mt-1 overflow-x-auto rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px]">
                                {JSON.stringify(run.input_summary, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <div className="font-semibold text-slate-700">Output Summary</div>
                              <pre className="mt-1 overflow-x-auto rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px]">
                                {JSON.stringify(run.output_summary, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {agentRuns.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No AI/ML agent runs recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Immutable Audit Log Viewer */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Append-Only Security & Governance Audit Trail ({auditLogs.length})
            </h3>
            <p className="text-xs text-slate-500">
              Every RBAC denial, consent change, statement commit, and OCR review is recorded synchronously
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={auditRoleFilter}
              onChange={(e) => setAuditRoleFilter(e.target.value as ActorRole | '')}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs"
            >
              <option value="">All Roles</option>
              <option value="MSME_OWNER">MSME_OWNER</option>
              <option value="MSME_FINANCE">MSME_FINANCE</option>
              <option value="BANK_RM">BANK_RM</option>
              <option value="AUDITOR">AUDITOR</option>
              <option value="SYSTEM">SYSTEM</option>
            </select>
            <select
              value={auditOutcomeFilter}
              onChange={(e) => setAuditOutcomeFilter(e.target.value as AuditOutcome | '')}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs"
            >
              <option value="">All Outcomes</option>
              <option value="SUCCESS">SUCCESS</option>
              <option value="DENIED">DENIED</option>
              <option value="ERROR">ERROR</option>
            </select>
            <button
              type="button"
              onClick={exportAuditJson}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> JSON
            </button>
            <button
              type="button"
              onClick={exportAuditCsv}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-4 py-3">Timestamp (IST)</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Resource</th>
                <th className="px-4 py-3">Consent ID</th>
                <th className="px-4 py-3">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
              {auditLogs.map((log) => (
                <tr
                  key={log.id}
                  className={log.outcome === 'DENIED' ? 'bg-rose-50/40' : 'hover:bg-slate-50'}
                >
                  <td className="whitespace-nowrap px-4 py-2.5 text-slate-500 tabular-nums">
                    {formatTimestampIST(log.created_at)}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-semibold text-slate-900">{log.actor_role}</span>
                    <span className="ml-1.5 text-slate-400">({log.actor_id})</span>
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-slate-800">{log.action}</td>
                  <td className="px-4 py-2.5 text-slate-600">
                    {log.resource_type}
                    {log.resource_id ? `:${log.resource_id}` : ''}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500">{log.consent_id || '—'}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge
                      tone={
                        log.outcome === 'SUCCESS'
                          ? 'emerald'
                          : log.outcome === 'DENIED'
                            ? 'rose'
                            : 'amber'
                      }
                    >
                      {log.outcome}
                    </StatusBadge>
                  </td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center font-sans text-slate-400">
                    No governance audit entries recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Danger Zone: Factory Reset / Restore Clean State */}
      <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-5 shadow-card">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
              <RotateCcw className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-rose-950">
                Factory Reset / Restore Clean State
              </h3>
              <p className="mt-0.5 text-xs text-rose-900/80">
                Erase all organizations, bank/FX accounts, transactions, imported batches, invoices, FX holdings, consents, referrals, agent runs, and audit logs to start fresh with zero records.
              </p>
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-rose-900">
                <input
                  type="checkbox"
                  checked={clearFxCache}
                  onChange={(e) => setClearFxCache(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-rose-600"
                />
                <span>Also clear cached Frankfurter ECB FX rates</span>
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setResetError(null);
              setShowResetModal(true);
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Factory Reset Workspace
          </button>
        </div>
      </div>

      {/* Explicit Confirmation Modal for Factory Reset */}
      {showResetModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4 backdrop-blur-[1px]"
          onClick={() => !resetting && setShowResetModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Confirm Factory Reset"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
                  <ShieldAlert className="h-5 w-5" />
                </span>
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    Confirm Factory Reset
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    This action permanently deletes all workspace data.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={resetting}
                onClick={() => setShowResetModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {resetError !== null && <ErrorBanner error={resetError} className="mt-3" />}

            <div className="mt-4 rounded-xl border border-rose-100 bg-rose-50/70 p-3 text-xs text-rose-900">
              All organizations, bank/FX accounts, bank ledger transactions, statement batches, uploaded invoices, FX holdings, consents, referrals, agent runs, and audit logs will be reset to <strong>0 records</strong>.
              <div className="mt-1.5 font-mono text-[11px] text-rose-800">
                clear_fx_cache: {String(clearFxCache)}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={resetting}
                onClick={() => setShowResetModal(false)}
                className="rounded-full border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resetting}
                onClick={handleFactoryReset}
                className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {resetting ? 'Resetting Workspace...' : 'Confirm Factory Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
