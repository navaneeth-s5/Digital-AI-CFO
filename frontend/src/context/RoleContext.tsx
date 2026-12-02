import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { setAuthContextSnapshot } from '../api/client';
import { getClients } from '../api/clients';
import { ActorRole, ClientProfileRecord } from '../types';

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

interface RoleContextValue {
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
  const [actorRole, setActorRoleState] = useState<Exclude<ActorRole, 'SYSTEM'>>('MSME_OWNER');
  const [clients, setClients] = useState<ClientProfileRecord[]>([]);
  const [clientsLoading, setClientsLoading] = useState<boolean>(true);
  const [clientsError, setClientsError] = useState<unknown>(null);
  const [clientId, setClientIdState] = useState<string>('');
  const clientIdRef = useRef<string>('');

  const [assistantOpen, setAssistantOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [setupModalMode, setSetupModalMode] = useState<SetupModalMode>('org');
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [bankTheme, setBankTheme] = useState<'default' | 'partner-bank'>('default');

  const roleMeta = ROLE_DIRECTORY[actorRole];
  const activeClient = useMemo(
    () => clients.find((c) => c.client_id === clientId) || null,
    [clients, clientId],
  );

  // Keep synchronous snapshot updated during render as well as mutations
  setAuthContextSnapshot({
    actorRole,
    actorId: roleMeta.actorId,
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
          actorId: roleMeta.actorId,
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
    [actorRole, roleMeta.actorId],
  );

  useEffect(() => {
    void refreshClients();
    // Initial load on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setActorRole = useCallback(
    (nextRole: Exclude<ActorRole, 'SYSTEM'>) => {
      const nextMeta = ROLE_DIRECTORY[nextRole];
      setAuthContextSnapshot({
        actorRole: nextRole,
        actorId: nextMeta.actorId,
        clientId: clientIdRef.current,
      });
      setActorRoleState(nextRole);
    },
    [],
  );

  const setViewMode = useCallback(
    (mode: ViewMode) => {
      const nextRole: Exclude<ActorRole, 'SYSTEM'> = mode === 'rm' ? 'BANK_RM' : 'MSME_OWNER';
      const nextMeta = ROLE_DIRECTORY[nextRole];
      setAuthContextSnapshot({
        actorRole: nextRole,
        actorId: nextMeta.actorId,
        clientId: clientIdRef.current,
      });
      setActorRoleState(nextRole);
    },
    [],
  );

  const setClientId = useCallback(
    (nextClientId: string) => {
      clientIdRef.current = nextClientId;
      setAuthContextSnapshot({
        actorRole,
        actorId: roleMeta.actorId,
        clientId: nextClientId,
      });
      setClientIdState(nextClientId);
    },
    [actorRole, roleMeta.actorId],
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
      actorRole,
      actorId: roleMeta.actorId,
      actorName: roleMeta.displayName,
      actorTitle: roleMeta.title,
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
      actorRole,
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
