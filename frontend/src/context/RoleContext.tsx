import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { getCurrentUser, loginUser, logoutUser, registerUser } from '../api/auth';
import {
  AUTH_EXPIRED_EVENT,
  clearStoredToken,
  getStoredToken,
  setAuthContextSnapshot,
  setStoredToken,
} from '../api/client';
import { getClients } from '../api/clients';
import {
  ActorRole,
  AuthLoginRequest,
  AuthRegisterRequest,
  AuthUser,
  ClientProfileRecord,
} from '../types';

export type ViewMode = 'msme' | 'rm';

export interface RoleMeta {
  role: ActorRole;
  actorId: string;
  displayName: string;
  title: string;
  mode: ViewMode;
}

export const ROLE_DIRECTORY: Record<Exclude<ActorRole, 'SYSTEM'>, RoleMeta> = {
  MSME_OWNER: {
    role: 'MSME_OWNER',
    actorId: 'usr_owner',
    displayName: 'Business Owner',
    title: 'Managing Director • Owner',
    mode: 'msme',
  },
  MSME_FINANCE: {
    role: 'MSME_FINANCE',
    actorId: 'usr_finance',
    displayName: 'Finance Controller',
    title: 'Treasury & Accounts Controller',
    mode: 'msme',
  },
  BANK_RM: {
    role: 'BANK_RM',
    actorId: 'rm_officer',
    displayName: 'Relationship Manager',
    title: 'Commercial Bank RM',
    mode: 'rm',
  },
  AUDITOR: {
    role: 'AUDITOR',
    actorId: 'usr_auditor',
    displayName: 'Compliance Auditor',
    title: 'Internal Risk & Audit',
    mode: 'msme',
  },
};

export type SetupModalMode = 'org' | 'account';
export type ToastTone = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

interface RoleContextValue {
  user: AuthUser | null;
  token: string | null;
  authLoading: boolean;
  login: (payload: AuthLoginRequest) => Promise<AuthUser>;
  register: (payload: AuthRegisterRequest) => Promise<AuthUser>;
  logout: () => Promise<void>;
  toast: ToastMessage | null;
  showToast: (message: string, tone?: ToastTone) => void;
  dismissToast: () => void;
  actorRole: Exclude<ActorRole, 'SYSTEM'>;
  actorId: string;
  actorName: string;
  actorTitle: string;
  clients: ClientProfileRecord[];
  clientsLoading: boolean;
  clientsError: unknown;
  refreshClients: (preferredClientId?: string) => Promise<ClientProfileRecord[]>;
  clientId: string;
  clientName: string;
  activeClient: ClientProfileRecord | null;
  viewMode: ViewMode;
  setActorRole: (role: Exclude<ActorRole, 'SYSTEM'>) => void;
  setViewMode: (mode: ViewMode) => void;
  setClientId: (clientId: string) => void;
  assistantOpen: boolean;
  setAssistantOpen: (open: boolean) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  setupModalOpen: boolean;
  setupModalMode: SetupModalMode;
  openSetupModal: (mode?: SetupModalMode) => void;
  closeSetupModal: () => void;
  workspaceVersion: number;
  bumpWorkspaceVersion: () => void;
  bankTheme: 'default' | 'partner-bank';
  setBankTheme: (theme: 'default' | 'partner-bank') => void;
}

const RoleContext = createContext<RoleContextValue | null>(null);

export const RoleProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [authLoading, setAuthLoading] = useState<boolean>(() => Boolean(getStoredToken()));
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [actorRoleOverride, setActorRoleOverride] = useState<Exclude<ActorRole, 'SYSTEM'> | null>(null);
  const [clients, setClients] = useState<ClientProfileRecord[]>([]);
  const [clientsLoading, setClientsLoading] = useState<boolean>(false);
  const [clientsError, setClientsError] = useState<unknown>(null);
  const [clientId, setClientIdState] = useState<string>('');
  const clientIdRef = useRef<string>('');

  const [assistantOpen, setAssistantOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [setupModalMode, setSetupModalMode] = useState<SetupModalMode>('org');
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [bankTheme, setBankTheme] = useState<'default' | 'partner-bank'>('default');

  const actorRole: Exclude<ActorRole, 'SYSTEM'> =
    actorRoleOverride ?? user?.role ?? 'MSME_OWNER';
  const roleMeta = ROLE_DIRECTORY[actorRole];
  const derivedActorId = user?.id || roleMeta.actorId;
  const activeClient = useMemo(
    () => clients.find((c) => c.client_id === clientId) || null,
    [clients, clientId],
  );

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, tone: ToastTone = 'info') => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  // Keep synchronous snapshot updated during render as well as mutations
  setAuthContextSnapshot({
    actorRole,
    actorId: derivedActorId,
    clientId,
  });

  const refreshClients = useCallback(
    async (preferredClientId?: string): Promise<ClientProfileRecord[]> => {
      setClientsLoading(true);
      setClientsError(null);
      try {
        const list = await getClients();
        setClients(list);

        let nextClientId = '';
        if (list.length > 0) {
          if (preferredClientId && list.some((c) => c.client_id === preferredClientId)) {
            nextClientId = preferredClientId;
          } else if (
            preferredClientId !== '' &&
            clientIdRef.current &&
            list.some((c) => c.client_id === clientIdRef.current)
          ) {
            nextClientId = clientIdRef.current;
          } else {
            nextClientId = list[0].client_id;
          }
        }

        clientIdRef.current = nextClientId;
        setAuthContextSnapshot({
          actorRole,
          actorId: derivedActorId,
          clientId: nextClientId,
        });
        setClientIdState(nextClientId);
        return list;
      } catch (err) {
        setClientsError(err);
        return [];
      } finally {
        setClientsLoading(false);
      }
    },
    [actorRole, derivedActorId],
  );

  // Hydrate authenticated user on mount
  useEffect(() => {
    const existingToken = getStoredToken();
    if (!existingToken) {
      setAuthLoading(false);
      return;
    }
    let cancelled = false;
    setAuthLoading(true);
    getCurrentUser()
      .then((me) => {
        if (cancelled) return;
        setUser(me);
        setToken(existingToken);
        setActorRoleOverride(null);
      })
      .catch(() => {
        if (cancelled) return;
        clearStoredToken();
        setToken(null);
        setUser(null);
      })
      .finally(() => {
        if (!cancelled) setAuthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Listen for 401 auth-expired events from API client
  useEffect(() => {
    const handleAuthExpired = () => {
      clearStoredToken();
      setToken(null);
      setUser(null);
      setActorRoleOverride(null);
      setClients([]);
      setClientIdState('');
      clientIdRef.current = '';
      showToast('Session expired. Please sign in again.', 'error');
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handleAuthExpired);
  }, [showToast]);

  // Load clients whenever authenticated user changes
  useEffect(() => {
    if (token && user) {
      void refreshClients(user.client_id || undefined);
    }
  }, [token, user, refreshClients]);

  const login = useCallback(
    async (payload: AuthLoginRequest): Promise<AuthUser> => {
      const res = await loginUser(payload);
      setStoredToken(res.access_token);
      setToken(res.access_token);
      setUser(res.user);
      setActorRoleOverride(null);
      showToast(`Welcome back, ${res.user.full_name}`, 'success');
      return res.user;
    },
    [showToast],
  );

  const register = useCallback(
    async (payload: AuthRegisterRequest): Promise<AuthUser> => {
      const res = await registerUser(payload);
      setStoredToken(res.access_token);
      setToken(res.access_token);
      setUser(res.user);
      setActorRoleOverride(null);
      showToast(`Account created for ${res.user.full_name}`, 'success');
      return res.user;
    },
    [showToast],
  );

  const logout = useCallback(async () => {
    try {
      if (getStoredToken()) {
        await logoutUser();
      }
    } catch {
      // Best-effort server logout
    } finally {
      clearStoredToken();
      setToken(null);
      setUser(null);
      setActorRoleOverride(null);
      setClients([]);
      setClientIdState('');
      clientIdRef.current = '';
      showToast('Signed out cleanly.', 'info');
    }
  }, [showToast]);

  const setActorRole = useCallback(
    (nextRole: Exclude<ActorRole, 'SYSTEM'>) => {
      setAuthContextSnapshot({
        actorRole: nextRole,
        actorId: derivedActorId,
        clientId: clientIdRef.current,
      });
      setActorRoleOverride(nextRole);
    },
    [derivedActorId],
  );

  const setViewMode = useCallback(
    (mode: ViewMode) => {
      const nextRole: Exclude<ActorRole, 'SYSTEM'> = mode === 'rm' ? 'BANK_RM' : 'MSME_OWNER';
      setAuthContextSnapshot({
        actorRole: nextRole,
        actorId: derivedActorId,
        clientId: clientIdRef.current,
      });
      setActorRoleOverride(nextRole);
    },
    [derivedActorId],
  );

  const setClientId = useCallback(
    (nextClientId: string) => {
      clientIdRef.current = nextClientId;
      setAuthContextSnapshot({
        actorRole,
        actorId: derivedActorId,
        clientId: nextClientId,
      });
      setClientIdState(nextClientId);
    },
    [actorRole, derivedActorId],
  );

  const openSetupModal = useCallback(
    (mode: SetupModalMode = 'org') => {
      setSetupModalMode(mode === 'account' && clients.length > 0 ? 'account' : 'org');
      setSetupModalOpen(true);
    },
    [clients.length],
  );

  const closeSetupModal = useCallback(() => {
    setSetupModalOpen(false);
  }, []);

  const bumpWorkspaceVersion = useCallback(() => {
    setWorkspaceVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (bankTheme === 'partner-bank') {
      document.documentElement.setAttribute('data-bank-theme', 'partner-bank');
    } else {
      document.documentElement.removeAttribute('data-bank-theme');
    }
  }, [bankTheme]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAssistantOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const value = useMemo<RoleContextValue>(
    () => ({
      user,
      token,
      authLoading,
      login,
      register,
      logout,
      toast,
      showToast,
      dismissToast,
      actorRole,
      actorId: derivedActorId,
      actorName: user?.full_name || roleMeta.displayName,
      actorTitle: user?.email || roleMeta.title,
      clients,
      clientsLoading,
      clientsError,
      refreshClients,
      clientId,
      clientName: activeClient?.business_name ?? '',
      activeClient,
      viewMode: roleMeta.mode,
      setActorRole,
      setViewMode,
      setClientId,
      assistantOpen,
      setAssistantOpen,
      searchOpen,
      setSearchOpen,
      setupModalOpen,
      setupModalMode,
      openSetupModal,
      closeSetupModal,
      workspaceVersion,
      bumpWorkspaceVersion,
      bankTheme,
      setBankTheme,
    }),
    [
      user,
      token,
      authLoading,
      login,
      register,
      logout,
      toast,
      showToast,
      dismissToast,
      actorRole,
      derivedActorId,
      roleMeta,
      clients,
      clientsLoading,
      clientsError,
      refreshClients,
      clientId,
      activeClient,
      setActorRole,
      setViewMode,
      setClientId,
      assistantOpen,
      searchOpen,
      setupModalOpen,
      setupModalMode,
      openSetupModal,
      closeSetupModal,
      workspaceVersion,
      bumpWorkspaceVersion,
      bankTheme,
    ],
  );

  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
};

export function useRole(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) {
    throw new Error('useRole must be used within a RoleProvider');
  }
  return ctx;
}
