import {
  AuthLoginRequest,
  AuthRegisterRequest,
  AuthResponse,
  AuthUser,
  AuthUserUpdateRequest,
} from '../types';
import { apiGet, apiPatch, apiPost } from './client';

export function loginUser(payload: AuthLoginRequest): Promise<AuthResponse> {
  return apiPost<AuthResponse>('/api/auth/login', payload);
}

export function registerUser(payload: AuthRegisterRequest): Promise<AuthResponse> {
  return apiPost<AuthResponse>('/api/auth/register', payload);
}

export function logoutUser(): Promise<{ ok?: boolean }> {
  return apiPost<{ ok?: boolean }>('/api/auth/logout');
}

export function getCurrentUser(): Promise<AuthUser> {
  return apiGet<AuthUser>('/api/auth/me');
}

export function updateCurrentUser(payload: AuthUserUpdateRequest): Promise<AuthUser> {
  return apiPatch<AuthUser>('/api/auth/me', payload);
}
