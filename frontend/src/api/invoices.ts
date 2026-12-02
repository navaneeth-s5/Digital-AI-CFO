import { apiGet, apiPatch, apiPost, apiPostForm } from './client';
import {
  InvoiceDirection,
  InvoiceDocType,
  InvoicePatchRequest,
  InvoiceReconcileRequest,
  InvoiceReconcileResponse,
  InvoiceRecord,
  InvoicesListResponse,
  InvoiceStatus,
  SupportedCurrency,
} from '../types';

export function uploadInvoice(params: {
  file: File;
  clientId: string;
  directionHint?: InvoiceDirection;
}): Promise<InvoiceRecord> {
  const form = new FormData();
  form.append('file', params.file);
  form.append('client_id', params.clientId);
  if (params.directionHint) {
    form.append('direction_hint', params.directionHint);
  }
  return apiPostForm<InvoiceRecord>('/api/invoices/upload', form);
}

export function getInvoices(params: {
  clientId: string;
  docType?: InvoiceDocType | '';
  currency?: SupportedCurrency | '';
  status?: InvoiceStatus | '';
  direction?: InvoiceDirection | '';
  search?: string;
}): Promise<InvoicesListResponse> {
  const qs = new URLSearchParams({ client_id: params.clientId });
  if (params.docType) qs.set('doc_type', params.docType);
  if (params.currency) qs.set('currency', params.currency);
  if (params.status) qs.set('status', params.status);
  if (params.direction) qs.set('direction', params.direction);
  if (params.search) qs.set('search', params.search);
  return apiGet<InvoicesListResponse>(`/api/invoices?${qs.toString()}`);
}

export function updateInvoice(
  invoiceId: string,
  payload: InvoicePatchRequest,
): Promise<InvoiceRecord> {
  return apiPatch<InvoiceRecord>(`/api/invoices/${encodeURIComponent(invoiceId)}`, payload);
}

export function reconcileInvoice(
  invoiceId: string,
  payload: InvoiceReconcileRequest,
): Promise<InvoiceReconcileResponse> {
  return apiPost<InvoiceReconcileResponse>(
    `/api/invoices/${encodeURIComponent(invoiceId)}/reconcile`,
    payload,
  );
}

export function getInvoicePageImageUrl(
  invoiceId: string,
  page: number,
  clientId: string,
): string {
  const qs = new URLSearchParams({ client_id: clientId });
  return `/api/invoices/${encodeURIComponent(invoiceId)}/page/${page}?${qs.toString()}`;
}
