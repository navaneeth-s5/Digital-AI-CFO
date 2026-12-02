import { apiGet } from './client';
import {
  ArApAgeingResponse,
  BusinessInsightsResponse,
  CockpitSummaryResponse,
  HealthResponse,
  InvoiceDirection,
} from '../types';

export function getHealth(): Promise<HealthResponse> {
  return apiGet<HealthResponse>('/api/health');
}

export function getCockpitSummary(
  clientId: string,
  base: string = 'INR',
): Promise<CockpitSummaryResponse> {
  const qs = new URLSearchParams({ client_id: clientId, base });
  return apiGet<CockpitSummaryResponse>(`/api/cockpit/summary?${qs.toString()}`);
}

export function getArApAgeing(
  clientId: string,
  direction: 'ALL' | InvoiceDirection = 'ALL',
): Promise<ArApAgeingResponse> {
  const qs = new URLSearchParams({ client_id: clientId, direction });
  return apiGet<ArApAgeingResponse>(`/api/ar-ap/ageing?${qs.toString()}`);
}

export function getBusinessInsights(
  clientId: string,
  days: number = 90,
): Promise<BusinessInsightsResponse> {
  const qs = new URLSearchParams({ client_id: clientId, days: String(days) });
  return apiGet<BusinessInsightsResponse>(`/api/insights/business?${qs.toString()}`);
}
