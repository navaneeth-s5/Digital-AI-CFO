import { apiDelete, apiGet, apiPost } from './client';
import {
  FxHoldingsUpsertRequest,
  FxHoldingsUpsertResponse,
  FxIntent,
  FxOverviewResponse,
  FxPredictionResponse,
  FxRefreshResponse,
  SupportedCurrency,
} from '../types';

export function getFxOverview(
  clientId: string,
  base: SupportedCurrency = 'INR',
): Promise<FxOverviewResponse> {
  const qs = new URLSearchParams({ client_id: clientId, base });
  return apiGet<FxOverviewResponse>(`/api/fx/overview?${qs.toString()}`);
}

export function upsertFxHoldings(
  payload: FxHoldingsUpsertRequest,
): Promise<FxHoldingsUpsertResponse> {
  return apiPost<FxHoldingsUpsertResponse>('/api/fx/holdings', payload);
}

export function deleteFxHolding(holdingId: string, clientId?: string): Promise<void> {
  const qs = clientId ? `?${new URLSearchParams({ client_id: clientId }).toString()}` : '';
  return apiDelete<void>(`/api/fx/holdings/${encodeURIComponent(holdingId)}${qs}`);
}

export function getFxPrediction(params: {
  pair: string;
  amount: number;
  horizon?: number;
  intent?: FxIntent;
  clientId: string;
}): Promise<FxPredictionResponse> {
  const qs = new URLSearchParams({
    pair: params.pair,
    amount: String(params.amount),
    horizon: String(params.horizon ?? 14),
    intent: params.intent ?? 'SELL_FX',
    client_id: params.clientId,
  });
  return apiGet<FxPredictionResponse>(`/api/fx/predict?${qs.toString()}`);
}

export function refreshFxRates(base: SupportedCurrency = 'INR'): Promise<FxRefreshResponse> {
  const qs = new URLSearchParams({ base });
  return apiPost<FxRefreshResponse>(`/api/fx/refresh?${qs.toString()}`);
}
