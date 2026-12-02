import { ActorRole, ErrorResponse } from '../types';

export interface AuthContextSnapshot {
  actorRole: ActorRole;
  actorId: string;
  clientId: string;
}

let currentAuthSnapshot: AuthContextSnapshot = {
  actorRole: 'MSME_OWNER',
  actorId: 'usr_owner',
  clientId: '',
};

export function setAuthContextSnapshot(next: AuthContextSnapshot): void {
  currentAuthSnapshot = next;
}

export function getAuthContextSnapshot(): AuthContextSnapshot {
  return currentAuthSnapshot;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details: Record<string, unknown>;
  requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export function buildGovernanceHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  const { actorRole, actorId, clientId } = getAuthContextSnapshot();
  headers.set('X-Actor-Role', actorRole);
  headers.set('X-Actor-Id', actorId);
  if (clientId) {
    headers.set('X-Client-Id', clientId);
  }
  return headers;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const fallbackMsg = res.statusText || `HTTP ${res.status}`;
  try {
    const data = (await res.json()) as Partial<ErrorResponse> & {
      detail?: string | { error?: ErrorResponse['error']; code?: string; message?: string };
    };
    if (data && data.error) {
      return new ApiError(
        res.status,
        data.error.code || `HTTP_${res.status}`,
        data.error.message || fallbackMsg,
        data.error.details || {},
        data.error.request_id,
      );
    }
    if (data && data.detail) {
      if (typeof data.detail === 'string') {
        return new ApiError(res.status, `HTTP_${res.status}`, data.detail);
      }
      if (data.detail.error) {
        return new ApiError(
          res.status,
          data.detail.error.code,
          data.detail.error.message,
          data.detail.error.details || {},
          data.detail.error.request_id,
        );
      }
      if (data.detail.message) {
        return new ApiError(res.status, data.detail.code || `HTTP_${res.status}`, data.detail.message);
      }
    }
  } catch {
    // Non-JSON error body
  }
  return new ApiError(res.status, `HTTP_${res.status}`, fallbackMsg);
}

export async function apiRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = buildGovernanceHeaders(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, { ...init, headers });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Backend server unreachable';
    throw new ApiError(0, 'NETWORK_ERROR', `Network connection failed: ${msg}`);
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export function apiGet<T>(url: string): Promise<T> {
  return apiRequest<T>(url, { method: 'GET' });
}

export function apiPost<T>(url: string, body?: unknown): Promise<T> {
  return apiRequest<T>(url, {
    method: 'POST',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export function apiPatch<T>(url: string, body?: unknown): Promise<T> {
  return apiRequest<T>(url, {
    method: 'PATCH',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export function apiPostForm<T>(url: string, formData: FormData): Promise<T> {
  return apiRequest<T>(url, {
    method: 'POST',
    body: formData,
  });
}

export function apiDelete<T = void>(url: string): Promise<T> {
  return apiRequest<T>(url, { method: 'DELETE' });
}
