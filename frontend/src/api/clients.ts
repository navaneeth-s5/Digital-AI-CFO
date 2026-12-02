import { apiGet, apiPost } from './client';
import { ClientCreateRequest, ClientProfileRecord } from '../types';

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
