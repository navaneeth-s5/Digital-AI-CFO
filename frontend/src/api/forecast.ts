import { apiGet } from './client';
import { CashflowForecastResponse } from '../types';

export function getCashflowForecast(
  clientId: string,
  horizon: 30 | 180 = 30,
): Promise<CashflowForecastResponse> {
  const qs = new URLSearchParams({ client_id: clientId, horizon: String(horizon) });
  return apiGet<CashflowForecastResponse>(`/api/forecast/cashflow?${qs.toString()}`);
}
