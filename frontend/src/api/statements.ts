import { apiDelete, apiGet, apiPatch, apiPost, apiPostForm } from './client';
import {
  AccountCreateRequest,
  AccountRecord,
  AccountUpdateRequest,
  AutoReconcileResponse,
  ManualTransactionBulkRequest,
  ManualTransactionBulkResponse,
  StatementBatchSummary,
  StatementCommitRequest,
  StatementCommitResponse,
  StatementParseResponse,
  SupportedCurrency,
  TransactionsListResponse,
} from '../types';

export function getAccounts(clientId: string): Promise<AccountRecord[]> {
  const qs = new URLSearchParams({ client_id: clientId });
  return apiGet<AccountRecord[]>(`/api/accounts?${qs.toString()}`);
}

export async function createAccount(
  payload: AccountCreateRequest,
): Promise<AccountRecord> {
  const res = await apiPost<AccountRecord | { account: AccountRecord }>(
    '/api/accounts',
    payload,
  );
  if ('account' in res && res.account) {
    return res.account;
  }
  return res as AccountRecord;
}

export async function updateAccount(
  accountId: string,
  payload: AccountUpdateRequest,
): Promise<AccountRecord> {
  const res = await apiPatch<AccountRecord | { account: AccountRecord }>(
    `/api/accounts/${encodeURIComponent(accountId)}`,
    payload,
  );
  if ('account' in res && res.account) {
    return res.account;
  }
  return res as AccountRecord;
}

export function deleteAccount(accountId: string): Promise<void> {
  return apiDelete<void>(`/api/accounts/${encodeURIComponent(accountId)}`);
}

export function parseBankStatement(params: {
  file: File;
  accountId: string;
  clientId: string;
  defaultCurrency?: SupportedCurrency;
}): Promise<StatementParseResponse> {
  const form = new FormData();
  form.append('file', params.file);
  form.append('account_id', params.accountId);
  form.append('client_id', params.clientId);
  if (params.defaultCurrency) {
    form.append('default_currency', params.defaultCurrency);
  }
  return apiPostForm<StatementParseResponse>('/api/bank-statements/parse', form);
}

export function commitBankStatement(
  payload: StatementCommitRequest,
): Promise<StatementCommitResponse> {
  return apiPost<StatementCommitResponse>('/api/bank-statements/commit', payload);
}

export function getStatementBatches(clientId: string): Promise<StatementBatchSummary[]> {
  const qs = new URLSearchParams({ client_id: clientId });
  return apiGet<StatementBatchSummary[]>(`/api/bank-statements/batches?${qs.toString()}`);
}

export function getTransactions(params: {
  clientId: string;
  accountId?: string;
  category?: string;
  direction?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<TransactionsListResponse> {
  const qs = new URLSearchParams({ client_id: params.clientId });
  if (params.accountId) qs.set('account_id', params.accountId);
  if (params.category) qs.set('category', params.category);
  if (params.direction) qs.set('direction', params.direction);
  if (params.search) qs.set('search', params.search);
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  return apiGet<TransactionsListResponse>(`/api/transactions?${qs.toString()}`);
}

export function createManualTransactions(
  payload: ManualTransactionBulkRequest,
): Promise<ManualTransactionBulkResponse> {
  return apiPost<ManualTransactionBulkResponse>('/api/transactions/manual', payload);
}

export function autoReconcileTransactions(clientId: string): Promise<AutoReconcileResponse> {
  return apiPost<AutoReconcileResponse>('/api/transactions/auto-reconcile', {
    client_id: clientId,
  });
}
