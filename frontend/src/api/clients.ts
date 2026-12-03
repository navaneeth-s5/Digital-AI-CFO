import { apiGet, apiPatch, apiPost } from './client';
import { ClientCreateRequest, ClientProfileRecord, ClientUpdateRequest } from '../types';

export function getClients(): Promise<ClientProfileRecord[]> {
  return apiGet<ClientProfileRecord[]>('/api/clients');
}

export async function createClient(
  payload: ClientCreateRequest,
): Promise<ClientProfileRecord> {
  const res = await apiPost<
    ClientProfileRecord | { client: ClientProfileRecord }
  >('/api/clients', payload);
  if ('client' in res && res.client) {
    return res.client;
  }
  return res as ClientProfileRecord;
}

export async function updateClient(
  clientId: string,
  payload: ClientUpdateRequest,
): Promise<ClientProfileRecord> {
  const res = await apiPatch<
    ClientProfileRecord | { client: ClientProfileRecord }
  >(`/api/clients/${encodeURIComponent(clientId)}`, payload);
  if ('client' in res && res.client) {
    return res.client;
  }
  return res as ClientProfileRecord;
}
