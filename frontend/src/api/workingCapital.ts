import { apiGet, apiPost } from './client';
import {
  WorkingCapitalGapResponse,
  WorkingCapitalReferralApproveRequest,
  WorkingCapitalReferralCreateRequest,
  WorkingCapitalReferralRecord,
} from '../types';

export function getWorkingCapitalGap(clientId: string): Promise<WorkingCapitalGapResponse> {
  const qs = new URLSearchParams({ client_id: clientId });
  return apiGet<WorkingCapitalGapResponse>(`/api/working-capital/gap?${qs.toString()}`);
}

export function getReferrals(clientId: string): Promise<WorkingCapitalReferralRecord[]> {
  const qs = new URLSearchParams({ client_id: clientId });
  return apiGet<WorkingCapitalReferralRecord[]>(`/api/working-capital/referrals?${qs.toString()}`);
}

export function createReferral(
  payload: WorkingCapitalReferralCreateRequest,
): Promise<WorkingCapitalReferralRecord> {
  return apiPost<WorkingCapitalReferralRecord>('/api/working-capital/referrals', payload);
}

export function approveReferral(
  referralId: string,
  payload: WorkingCapitalReferralApproveRequest,
): Promise<WorkingCapitalReferralRecord> {
  return apiPost<WorkingCapitalReferralRecord>(
    `/api/working-capital/referrals/${encodeURIComponent(referralId)}/approve`,
    payload,
  );
}

export function declineReferral(
  referralId: string,
  reason?: string,
): Promise<WorkingCapitalReferralRecord> {
  return apiPost<WorkingCapitalReferralRecord>(
    `/api/working-capital/referrals/${encodeURIComponent(referralId)}/decline`,
    { reason },
  );
}
