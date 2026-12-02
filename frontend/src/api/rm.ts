import { apiGet, apiPost } from './client';
import {
  RmActionRequest,
  RmActionResponse,
  RmClientBriefResponse,
  RmPortfolioResponse,
} from '../types';

export function getRmPortfolio(rmId: string = 'ALL'): Promise<RmPortfolioResponse> {
  const qs = new URLSearchParams({ rm_id: rmId });
  return apiGet<RmPortfolioResponse>(`/api/rm/portfolio?${qs.toString()}`);
}

export function getRmClientBrief(clientId: string): Promise<RmClientBriefResponse> {
  return apiGet<RmClientBriefResponse>(`/api/rm/clients/${encodeURIComponent(clientId)}/brief`);
}

export function postRmClientAction(
  clientId: string,
  payload: RmActionRequest,
): Promise<RmActionResponse> {
  return apiPost<RmActionResponse>(
    `/api/rm/clients/${encodeURIComponent(clientId)}/actions`,
    payload,
  );
}
