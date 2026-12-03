import { apiGet, apiPost } from './client';
import {
  ActorRole,
  AgentRunRecord,
  AgentType,
  AuditLogRecord,
  AuditOutcome,
  ConsentCreateRequest,
  ConsentCreateResponse,
  ConsentRecord,
  ConsentRevokeResponse,
  FactoryResetRequest,
  FactoryResetResponse,
  LlmProviderStatus,
} from '../types';

export function updateLlmConfig(useLocalOllama: boolean): Promise<{
  updated_by: string;
  use_local_ollama: boolean;
  llm_provider: LlmProviderStatus;
}> {
  return apiPost('/api/governance/llm-config', { use_local_ollama: useLocalOllama });
}

export function getConsents(clientId: string): Promise<ConsentRecord[]> {
  const qs = new URLSearchParams({ client_id: clientId });
  return apiGet<ConsentRecord[]>(`/api/governance/consents?${qs.toString()}`);
}

export function createConsent(payload: ConsentCreateRequest): Promise<ConsentCreateResponse> {
  return apiPost<ConsentCreateResponse>('/api/governance/consents', payload);
}

export function revokeConsent(
  consentId: string,
  reason: string = 'Revoked by MSME owner',
): Promise<ConsentRevokeResponse> {
  return apiPost<ConsentRevokeResponse>(
    `/api/governance/consents/${encodeURIComponent(consentId)}/revoke`,
    { reason },
  );
}

export function getAgentRuns(params: {
  clientId: string;
  agentType?: AgentType | '';
  limit?: number;
}): Promise<AgentRunRecord[]> {
  const qs = new URLSearchParams({ client_id: params.clientId });
  if (params.agentType) qs.set('agent_type', params.agentType);
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  return apiGet<AgentRunRecord[]>(`/api/governance/agent-runs?${qs.toString()}`);
}

export function getAuditLogs(params: {
  clientId: string;
  actorRole?: ActorRole | '';
  outcome?: AuditOutcome | '';
  limit?: number;
}): Promise<AuditLogRecord[]> {
  const qs = new URLSearchParams({ client_id: params.clientId });
  if (params.actorRole) qs.set('actor_role', params.actorRole);
  if (params.outcome) qs.set('outcome', params.outcome);
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  return apiGet<AuditLogRecord[]>(`/api/governance/audit-logs?${qs.toString()}`);
}

export function factoryResetWorkspace(
  payload: FactoryResetRequest = { confirm: true, clear_fx_cache: false },
): Promise<FactoryResetResponse> {
  return apiPost<FactoryResetResponse>('/api/governance/factory-reset', payload);
}

export function setPeriodLock(
  clientId: string,
  periodLockDate: string | null,
): Promise<{
  client_id: string;
  period_lock_date: string | null;
  updated_at?: string;
}> {
  return apiPost('/api/governance/period-lock', {
    client_id: clientId,
    period_lock_date: periodLockDate,
  });
}
