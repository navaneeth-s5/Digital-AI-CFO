import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Briefcase,
  CheckCircle2,
  FileCheck2,
  Landmark,
  Lock,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { ApiError } from '../api/client';
import { getRmClientBrief, getRmPortfolio, postRmClientAction } from '../api/rm';
import { SignalSeverityBadge, StatusBadge } from '../components/Badge';
import {
  ConsentShieldCard,
  EmptyState,
  ErrorBanner,
  SkeletonCard,
} from '../components/FeedbackStates';
import { HeroKpiCard, SiblingKpiCard } from '../components/KpiCard';
import { useRole } from '../context/RoleContext';
import {
  RmClientBriefResponse,
  RmPortfolioClientItem,
  RmPortfolioResponse,
} from '../types';
import {
  formatCategoryLabel,
  formatINR,
  formatTimestampIST,
} from '../utils/format';

export const RmWorkspacePage: React.FC = () => {
  const { actorRole, setViewMode, openSetupModal, workspaceVersion } = useRole();
  const navigate = useNavigate();

  const [portfolio, setPortfolio] = useState<RmPortfolioResponse | null>(null);
  const [loadingPortfolio, setLoadingPortfolio] = useState(true);
  const [portfolioError, setPortfolioError] = useState<unknown>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [consentFilter, setConsentFilter] = useState<'ALL' | 'ACTIVE' | 'UNCONSENTED'>('ALL');

  // Selected Client AI Brief Drawer / Panel
  const [selectedClient, setSelectedClient] = useState<RmPortfolioClientItem | null>(null);
  const [brief, setBrief] = useState<RmClientBriefResponse | null>(null);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [briefError, setBriefError] = useState<unknown>(null);

  // Referral RM Action state
  const [rmNotesByRef, setRmNotesByRef] = useState<Record<string, string>>({});
  const [updatingRefId, setUpdatingRefId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const loadPortfolio = useCallback(async () => {
    setLoadingPortfolio(true);
    setPortfolioError(null);
    try {
      const res = await getRmPortfolio('ALL');
      setPortfolio(res);
    } catch (err) {
      setPortfolioError(err);
      setPortfolio(null);
    } finally {
      setLoadingPortfolio(false);
    }
  }, [actorRole, workspaceVersion]);

  useEffect(() => {
    loadPortfolio();
  }, [loadPortfolio]);

  const openClientBrief = async (client: RmPortfolioClientItem) => {
    setSelectedClient(client);
    setBrief(null);
    setBriefError(null);
    setActionFeedback(null);
    setLoadingBrief(true);
    try {
      const res = await getRmClientBrief(client.client_id);
      setBrief(res);
    } catch (err) {
      setBriefError(err);
    } finally {
      setLoadingBrief(false);
    }
  };

  const handleRmReferralAction = async (
    clientIdTarget: string,
    referralId: string,
    newStatus: 'RM_IN_PROGRESS' | 'BANK_SANCTIONED' | 'BANK_CLOSED',
  ) => {
    setUpdatingRefId(referralId);
    setActionFeedback(null);
    setBriefError(null);
    try {
      const res = await postRmClientAction(clientIdTarget, {
        referral_id: referralId,
        new_status: newStatus,
        rm_notes:
          rmNotesByRef[referralId] ||
          `Updated to ${newStatus} by Bank RM in Portfolio 360.`,
      });
      setActionFeedback(
        `Referral ${res.referral.id} updated to ${res.referral.status} (Audit: ${res.audit_log_id}).`,
      );
      await loadPortfolio();
      if (selectedClient) {
        const refreshedBrief = await getRmClientBrief(selectedClient.client_id);
        setBrief(refreshedBrief);
      }
    } catch (err) {
      setBriefError(err);
    } finally {
      setUpdatingRefId(null);
    }
  };

  const kpis = useMemo(() => {
    if (!portfolio) return null;
    const consented = portfolio.clients.filter((c) => c.consent_status === 'ACTIVE');
    const totalCash = consented.reduce((acc, c) => acc + (c.total_cash_balance_inr ?? 0), 0);
    const totalFx = consented.reduce((acc, c) => acc + (c.fx_exposure_inr ?? 0), 0);
    const earlyWarningCount = consented.filter(
      (c) =>
        c.risk_band === 'WATCH' ||
        c.risk_band === 'HIGH' ||
        (c.projected_30d_gap_inr ?? 0) > 0,
    ).length;
    return {
      totalExposure: totalCash + totalFx,
      totalFx,
      earlyWarningCount,
    };
  }, [portfolio]);

  const filteredClients = useMemo(() => {
    if (!portfolio) return [];
    const q = searchQuery.trim().toLowerCase();
    return portfolio.clients.filter((c) => {
      if (consentFilter === 'ACTIVE' && c.consent_status !== 'ACTIVE') return false;
      if (consentFilter === 'UNCONSENTED' && c.consent_status === 'ACTIVE') return false;
      if (!q) return true;
      return (
        c.business_name.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.client_id.toLowerCase().includes(q)
      );
    });
  }, [portfolio, searchQuery, consentFilter]);

  const signalsFeed = useMemo(() => {
    if (!portfolio) return [];
    const items: Array<{
      client: RmPortfolioClientItem;
      severity: 'High' | 'Medium' | 'Low';
      kind: 'risk' | 'opportunity';
      title: string;
      subtitle: string;
    }> = [];

    for (const c of portfolio.clients) {
      if (c.consent_status !== 'ACTIVE') {
        items.push({
          client: c,
          severity: 'Low',
          kind: 'risk',
          title: `${c.business_name} — Consent ${c.consent_status}`,
          subtitle: 'All financial metrics strictly redacted until MSME owner grants consent.',
        });
        continue;
      }
      if ((c.projected_30d_gap_inr ?? 0) > 0) {
        items.push({
          client: c,
          severity: 'High',
          kind: 'risk',
          title: `${c.business_name} — ${formatINR(c.projected_30d_gap_inr, { compact: true })} 30d Gap`,
          subtitle: c.approved_referrals_count > 0
            ? `${c.approved_referrals_count} customer-approved referral waiting for RM action`
            : 'Shortfall detected; monitor working-capital readiness',
        });
      }
      if ((c.fx_exposure_inr ?? 0) > 500000) {
        items.push({
          client: c,
          severity: 'High',
          kind: 'opportunity',
          title: `${c.business_name} — FX Hedging Opportunity`,
          subtitle: `${formatINR(c.fx_exposure_inr, { compact: true })} active FX exposure • Discuss EEFC / Forward cover`,
        });
      } else if (c.opportunity_signal) {
        items.push({
          client: c,
          severity: 'Medium',
          kind: 'opportunity',
          title: c.business_name,
          subtitle: c.opportunity_signal,
        });
      }
    }
    return items;
  }, [portfolio]);

  // If MSME role tries to access RM Portfolio -> show real 403 RBAC boundary shield
  if (portfolioError instanceof ApiError && portfolioError.status === 403) {
    return (
      <ConsentShieldCard
        code={portfolioError.code}
        message={portfolioError.message}
        title="Bank RM Intelligence Workspace Requires Bank RM Role"
        primaryCtaLabel="Switch to Bank RM Intelligence Mode"
        onPrimaryCta={() => setViewMode('rm')}
        secondaryCtaLabel="Return to MSME Cockpit"
        onSecondaryCta={() => navigate('/')}
      />
    );
  }

  if (loadingPortfolio && !portfolio) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-5">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <SkeletonCard className="h-72" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {portfolioError !== null && (
        <ErrorBanner error={portfolioError} onRetry={loadPortfolio} />
      )}

      {/* 5-Card Executive RM KPI Strip */}
      {portfolio && kpis && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
          <HeroKpiCard
            label="Managed Consented Exposure"
            value={formatINR(kpis.totalExposure, { compact: true })}
            icon={Landmark}
            deltaText={`${portfolio.consented_clients_count}/${portfolio.total_clients} Consented`}
            deltaTone="positive"
            subtext={
              portfolio.rm_id === 'ALL' ? 'Portfolio: All RMs' : `RM: ${portfolio.rm_id}`
            }
          />
          <SiblingKpiCard
            label="Active Portfolio MSMEs"
            value={String(portfolio.total_clients)}
            unit="Entities"
            icon={Users}
            badgeText={`${portfolio.consented_clients_count} Active Consent`}
            badgeTone="emerald"
            subtext="CBS-Independent feed"
          />
          <SiblingKpiCard
            label="Cross-Border FX Volume"
            value={formatINR(kpis.totalFx, { compact: true })}
            icon={TrendingUp}
            badgeText="Multi-Currency"
            badgeTone="indigo"
            subtext="Consented FX exposure"
          />
          <SiblingKpiCard
            label="Open Approved Leads"
            value={String(portfolio.open_approved_referrals_count)}
            unit="Referrals"
            icon={FileCheck2}
            badgeText="MSME Approved"
            badgeTone={portfolio.open_approved_referrals_count > 0 ? 'emerald' : 'slate'}
            subtext="Ready for underwriting"
          />
          <SiblingKpiCard
            label="Early-Warning Accounts"
            value={String(kpis.earlyWarningCount)}
            unit="Accounts"
            icon={Activity}
            badgeText={kpis.earlyWarningCount > 0 ? '30d Liquidity Watch' : 'All Healthy'}
            badgeTone={kpis.earlyWarningCount > 0 ? 'amber' : 'emerald'}
            subtext="Within consented scope"
          />
        </div>
      )}

      {/* Portfolio Table (8 cols) + Client Signals Feed (4 cols) */}
      {portfolio && portfolio.clients.length === 0 ? (
        <EmptyState
          icon={Briefcase}
          title="No MSME organizations onboarded yet"
          description="Once an organization is configured in MSME Digital CFO, it appears here with its live consent status (MISSING / ACTIVE / REVOKED). All financial metrics remain strictly redacted until the MSME owner grants explicit Bank RM consent."
          primaryAction={{
            label: '+ Setup MSME Organization',
            onClick: () => openSetupModal('org'),
          }}
          secondaryAction={{
            label: 'Switch to MSME Digital CFO',
            onClick: () => {
              setViewMode('msme');
              navigate('/');
            },
          }}
        />
      ) : (
      portfolio && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* MSME Portfolio Table */}
          <div className="rounded-2xl border border-slate-200 bg-white shadow-card xl:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Consented MSME Portfolio 360
                </h2>
                <p className="text-xs text-slate-500">
                  Unconsented or revoked accounts have all financial metrics redacted automatically
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search client or industry..."
                    className="w-44 rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>
                <select
                  value={consentFilter}
                  onChange={(e) =>
                    setConsentFilter(e.target.value as 'ALL' | 'ACTIVE' | 'UNCONSENTED')
                  }
                  className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                >
                  <option value="ALL">All Consents</option>
                  <option value="ACTIVE">Active Consent</option>
                  <option value="UNCONSENTED">Revoked / Missing</option>
                </select>
                <button
                  type="button"
                  onClick={loadPortfolio}
                  className="rounded-xl border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                  aria-label="Refresh portfolio"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">MSME Client</th>
                    <th className="px-4 py-3">Consent Status</th>
                    <th className="px-4 py-3">Health & Risk</th>
                    <th className="px-4 py-3 text-right">Cash / 30d Gap</th>
                    <th className="px-4 py-3 text-right">FX Exposure</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredClients.map((client) => {
                    const isConsented = client.consent_status === 'ACTIVE';
                    const isSelected = selectedClient?.client_id === client.client_id;
                    return (
                      <tr
                        key={client.client_id}
                        className={`transition hover:bg-slate-50/80 ${
                          isSelected ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">
                            {client.business_name}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {client.industry} • {formatCategoryLabel(client.relationship_tier)}
                          </div>
                        </td>

                        <td className="px-4 py-3">
                          <StatusBadge
                            tone={
                              client.consent_status === 'ACTIVE'
                                ? 'emerald'
                                : client.consent_status === 'REVOKED'
                                  ? 'rose'
                                  : 'amber'
                            }
                          >
                            {client.consent_status === 'ACTIVE' ? (
                              <ShieldCheck className="h-3 w-3" />
                            ) : (
                              <Lock className="h-3 w-3" />
                            )}
                            {client.consent_status}
                          </StatusBadge>
                        </td>

                        <td className="px-4 py-3">
                          {isConsented && client.health_score !== null ? (
                            <div className="flex items-center gap-2 tabular-nums">
                              <span className="font-mono font-bold text-slate-900">
                                {client.health_score}/100
                              </span>
                              {client.risk_band && (
                                <StatusBadge
                                  tone={
                                    client.risk_band === 'LOW'
                                      ? 'emerald'
                                      : client.risk_band === 'MODERATE'
                                        ? 'sky'
                                        : client.risk_band === 'WATCH'
                                          ? 'amber'
                                          : 'rose'
                                  }
                                >
                                  {client.risk_band}
                                </StatusBadge>
                              )}
                            </div>
                          ) : (
                            <span className="font-mono text-[11px] italic text-slate-400">
                              Redacted (No Consent)
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right tabular-nums">
                          {isConsented ? (
                            <div>
                              <div className="font-mono font-semibold text-slate-900">
                                {formatINR(client.total_cash_balance_inr, { compact: true })}
                              </div>
                              {(client.projected_30d_gap_inr ?? 0) > 0 && (
                                <div className="font-mono text-[11px] font-semibold text-rose-600">
                                  Gap: -{formatINR(client.projected_30d_gap_inr, { compact: true })}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="font-mono text-[11px] italic text-slate-400">
                              Redacted
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {isConsented ? (
                            <span className="font-semibold text-slate-900">
                              {formatINR(client.fx_exposure_inr, { compact: true })}
                            </span>
                          ) : (
                            <span className="text-[11px] italic text-slate-400">Redacted</span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openClientBrief(client)}
                            className={`rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition ${
                              isConsented
                                ? 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                                : 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                            }`}
                          >
                            {isConsented ? 'Open Brief' : 'Test Access Gate'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredClients.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                        No organizations match the current search or consent filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Client Signals Feed (Dual-Meaning Badges) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card xl:col-span-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#2563EB]" />
                <h3 className="text-sm font-semibold text-slate-900">
                  Portfolio Client Signals
                </h3>
              </div>
              <span className="text-[11px] text-slate-400">{signalsFeed.length} active</span>
            </div>

            <div className="mt-3 space-y-2.5">
              {signalsFeed.map((sig, i) => (
                <div
                  key={`${sig.client.client_id}_${i}`}
                  onClick={() => openClientBrief(sig.client)}
                  className="cursor-pointer rounded-xl border border-slate-200 p-3 transition hover:border-blue-300 hover:bg-blue-50/20"
                >
                  <div className="flex items-center justify-between gap-2">
                    <SignalSeverityBadge severity={sig.severity} kind={sig.kind} />
                    <span className="font-mono text-[10px] text-slate-400">
                      {sig.client.approved_referrals_count > 0
                        ? `${sig.client.approved_referrals_count} Lead(s)`
                        : sig.client.consent_status}
                    </span>
                  </div>
                  <div className="mt-2 text-xs font-semibold text-slate-900">{sig.title}</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                    {sig.subtitle}
                  </p>
                </div>
              ))}
              {signalsFeed.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-400">
                  No portfolio signals active yet.
                </div>
              )}
            </div>
          </div>
        </div>
      ))}

      {/* AI Conversation Brief & Customer-Approved Referral Action Panel */}
      {selectedClient && (
        <div className="rounded-2xl border border-blue-200 bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-[#2563EB]">
                <Briefcase className="h-4 w-4" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  AI RM Conversation Brief — {selectedClient.business_name}
                </h3>
                <p className="text-xs text-slate-500">
                  Purpose-limited advisory brief • Raw bank transactions & supplier invoices omitted unless explicitly consented
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedClient(null);
                setBrief(null);
                setBriefError(null);
              }}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {loadingBrief && <SkeletonCard className="mt-4 h-48" />}

          {!loadingBrief && briefError instanceof ApiError && briefError.status === 403 && (
            <div className="mt-4">
              <ConsentShieldCard
                code={briefError.code}
                message={briefError.message}
                title={`Access Blocked for ${selectedClient.business_name}`}
                primaryCtaLabel="Inspect Consent in Governance"
                onPrimaryCta={() => navigate('/governance')}
              />
            </div>
          )}

          {!loadingBrief && briefError !== null && !(briefError instanceof ApiError && briefError.status === 403) && (
            <ErrorBanner error={briefError} className="mt-4" />
          )}

          {actionFeedback && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              {actionFeedback}
            </div>
          )}

          {!loadingBrief && brief && (
            <div className="mt-4 space-y-5">
              {/* Consent Scope Strip & Key Consented Metrics */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/50 px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  <span className="font-semibold text-emerald-900">
                    Active Consent {brief.consent_id}:
                  </span>
                  {brief.consent_scopes.map((sc) => (
                    <span
                      key={sc}
                      className="rounded-full bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 border border-emerald-200"
                    >
                      {sc}
                    </span>
                  ))}
                </div>
                <span className="font-mono text-[10px] text-slate-500">
                  Agent Run: {brief.agent_run_id} • {formatTimestampIST(brief.generated_at)}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-xs">
                  <div className="font-semibold text-slate-900">Health & Primary Bank Share</div>
                  <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                    <span className="text-2xl font-bold text-slate-900">
                      {brief.health_score}/100
                    </span>
                    <StatusBadge tone="indigo">{brief.risk_band}</StatusBadge>
                  </div>
                  <div className="mt-1 text-slate-600 tabular-nums">
                    Primary Share: <strong>{brief.primary_bank_share_pct.toFixed(1)}%</strong> • Turnover{' '}
                    {formatINR(brief.annual_turnover_inr, { compact: true })}
                  </div>
                  <ul className="mt-3 space-y-1 text-slate-700 list-disc pl-4">
                    {brief.health_drivers.map((d, idx) => (
                      <li key={idx}>{d}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-xs">
                  <div className="font-semibold text-slate-900">Cashflow & FX Advisory Angle</div>
                  <p className="mt-2 leading-relaxed text-slate-700">
                    {brief.cashflow_pressure_summary}
                  </p>
                  <div className="mt-3 border-t border-slate-200 pt-2.5 font-semibold text-slate-900">
                    FX Hedging Angle
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-700">{brief.fx_hedging_angle}</p>
                </div>

                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-indigo-950">
                    <MessageSquare className="h-3.5 w-3.5 text-[#5B4CE2]" />
                    Suggested RM Talking Points
                  </div>
                  <ul className="mt-2.5 space-y-2 text-slate-700">
                    {brief.suggested_talking_points.map((tp, idx) => (
                      <li
                        key={idx}
                        className="rounded-lg border border-indigo-100 bg-white px-2.5 py-2 leading-snug"
                      >
                        {tp}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Customer-Approved Working-Capital Referrals */}
              <div className="rounded-2xl border border-slate-200 p-4">
                <h4 className="text-sm font-semibold text-slate-900">
                  Customer-Approved Working-Capital Referrals ({brief.approved_referrals.length})
                </h4>
                <div className="mt-3 space-y-3">
                  {brief.approved_referrals.map((ref) => (
                    <div
                      key={ref.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-slate-900">{ref.id}</span>
                          <span className="ml-2 font-semibold text-slate-800">
                            {formatCategoryLabel(ref.recommended_facility)} •{' '}
                            {formatINR(ref.requested_amount_inr)}
                          </span>
                        </div>
                        <StatusBadge
                          tone={
                            ref.status === 'BANK_SANCTIONED'
                              ? 'emerald'
                              : ref.status === 'RM_IN_PROGRESS'
                                ? 'indigo'
                                : 'amber'
                          }
                        >
                          {ref.status}
                        </StatusBadge>
                      </div>
                      <p className="mt-1.5 text-slate-600">{ref.rationale}</p>

                      {actorRole === 'BANK_RM' && (
                        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                          <input
                            type="text"
                            value={rmNotesByRef[ref.id] ?? ref.rm_notes ?? ''}
                            onChange={(e) =>
                              setRmNotesByRef((prev) => ({ ...prev, [ref.id]: e.target.value }))
                            }
                            placeholder="Add RM underwriting / outreach note..."
                            className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={updatingRefId === ref.id}
                              onClick={() =>
                                handleRmReferralAction(
                                  brief.client_id,
                                  ref.id,
                                  'RM_IN_PROGRESS',
                                )
                              }
                              className="rounded-full bg-[#2563EB] px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
                            >
                              Mark In Progress
                            </button>
                            <button
                              type="button"
                              disabled={updatingRefId === ref.id}
                              onClick={() =>
                                handleRmReferralAction(
                                  brief.client_id,
                                  ref.id,
                                  'BANK_SANCTIONED',
                                )
                              }
                              className="rounded-full bg-emerald-600 px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                            >
                              Sanction Facility
                            </button>
                            <button
                              type="button"
                              disabled={updatingRefId === ref.id}
                              onClick={() =>
                                handleRmReferralAction(brief.client_id, ref.id, 'BANK_CLOSED')
                              }
                              className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                              Close
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  {brief.approved_referrals.length === 0 && (
                    <div className="text-xs text-slate-500">
                      No MSME-approved working capital referrals currently open for this client.
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
