import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { WorkspaceState } from '../data/seedData';
import { storageService } from '../services/storageService';
import {
  createClientRecord,
  updateClientRecord,
  deleteClientRecord,
  createCreatorRecord,
  updateCreatorRecord,
  deleteCreatorRecord,
  createContentAssetRecord,
  updateContentAssetRecord,
  deleteContentAssetRecord,
  createUsageRightRecord,
  updateUsageRightRecord,
  deleteUsageRightRecord,
  getUsageRightVersionsRecord,
  reconcileUsageRightNotificationsRecord,
  markUsageRightNotificationReadRecord,
  markAllUsageRightNotificationsReadRecord,
  createCampaignRecord,
  updateCampaignRecord,
  deleteCampaignRecord,
  createDocumentRecord,
  getDocumentSignedUrlRecord,
  deleteDocumentRecord,
  getDocumentAuditHistoryRecord,
  saveWorkspaceSettingsRecord,
} from '../services/supabase/workspaceService';
import {
  ActivityLogItem,
  Campaign,
  Client,
  ContentAsset,
  Creator,
  DocumentRecord,
  DocumentAuditEntry,
  WorkspaceNotification,
  UsageRight,
  UsageRightVersion,
  WorkspaceRole,
  WorkspaceSettings,
  WorkspaceSummary,
} from '../types/domain';
import {
  computeEffectiveStatus,
  daysUntil,
  getUTCISODate,
  REFERENCE_TODAY,
} from '../utils/rightsEngine';

interface WorkspaceContextValue {
  state: WorkspaceState;
  currentRole: WorkspaceRole;
  canWrite: boolean;
  isAdmin: boolean;
  isReadOnly: boolean;
  isAuthenticatedWorkspace: boolean;
  availableWorkspaces: WorkspaceSummary[];
  switchWorkspace: (organizationId: string) => void;
  notifications: WorkspaceNotification[];
  unreadCount: number;
  notificationsLoading: boolean;
  notificationError: string;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  // Clients
  addClient: (client: Omit<Client, 'id' | 'createdAt'>) => Promise<Client>;
  updateClient: (id: string, patch: Partial<Client>) => Promise<void>;
  deleteClient: (id: string) => Promise<void>;
  // Creators
  addCreator: (creator: Omit<Creator, 'id' | 'createdAt'>) => Promise<Creator>;
  updateCreator: (id: string, patch: Partial<Creator>) => Promise<void>;
  deleteCreator: (id: string) => Promise<void>;
  // Content Assets
  addContentAsset: (asset: Omit<ContentAsset, 'id' | 'dateAdded'>) => Promise<ContentAsset>;
  updateContentAsset: (id: string, patch: Partial<ContentAsset>) => Promise<void>;
  deleteContentAsset: (id: string) => Promise<void>;
  // Usage Rights
  addUsageRight: (right: Omit<UsageRight, 'id' | 'updatedAt'>) => Promise<UsageRight>;
  updateUsageRight: (id: string, patch: Partial<UsageRight>) => Promise<void>;
  deleteUsageRight: (id: string) => Promise<void>;
  getUsageRightVersions: (id: string) => Promise<UsageRightVersion[]>;
  // Campaigns
  addCampaign: (campaign: Omit<Campaign, 'id'>) => Promise<Campaign>;
  updateCampaign: (id: string, patch: Partial<Campaign>) => Promise<void>;
  deleteCampaign: (id: string) => Promise<void>;
  // Documents
  addDocument: (
    doc: Omit<DocumentRecord, 'id' | 'uploadedAt' | 'storagePath'>,
    file: File
  ) => Promise<DocumentRecord>;
  getDocumentSignedUrl: (id: string, download: boolean) => Promise<string>;
  getDocumentAuditHistory: (id: string) => Promise<DocumentAuditEntry[]>;
  deleteDocument: (id: string) => Promise<void>;
  // Settings & Reset
  updateSettings: (patch: Partial<WorkspaceSettings>) => Promise<void>;
  canResetSampleWorkspace: boolean;
  resetWorkspaceData: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function createId(_prefix: string): string {
  return crypto.randomUUID();
}

function nowTimestamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${REFERENCE_TODAY} ${hh}:${mm}`;
}

interface WorkspaceProviderProps {
  children: React.ReactNode;
  initialState?: WorkspaceState;
  persistToLocalStorage?: boolean;
  persistToSupabase?: boolean;
  onSwitchWorkspace?: (organizationId: string) => void;
}

export const WorkspaceProvider: React.FC<WorkspaceProviderProps> = ({
  children,
  initialState,
  persistToLocalStorage = true,
  persistToSupabase = false,
  onSwitchWorkspace,
}) => {
  const [state, setState] = useState<WorkspaceState>(
    () => initialState ?? storageService.loadWorkspace()
  );
  const [persistedNotifications, setPersistedNotifications] = useState<
    WorkspaceNotification[]
  >([]);
  const [notificationsLoading, setNotificationsLoading] =
    useState(persistToSupabase);
  const [notificationError, setNotificationError] = useState('');

  const refreshPersistentNotifications = useCallback(async (): Promise<void> => {
    if (!persistToSupabase) return;

    setNotificationsLoading(true);
    try {
      const loaded = await reconcileUsageRightNotificationsRecord();
      setPersistedNotifications(loaded);
      setNotificationError('');
    } catch (error) {
      setNotificationError(
        error instanceof Error ? error.message : 'Unable to load rights alerts.'
      );
    } finally {
      setNotificationsLoading(false);
    }
  }, [persistToSupabase]);

  useEffect(() => {
    if (persistToSupabase) {
      void refreshPersistentNotifications();
    } else {
      setNotificationsLoading(false);
    }
  }, [persistToSupabase, refreshPersistentNotifications]);

  useEffect(() => {
    if (persistToLocalStorage) {
      storageService.saveWorkspace(state);
    }
  }, [state, persistToLocalStorage]);

  const currentRole: WorkspaceRole = state.currentRole ?? 'owner_admin';
  const canWrite = currentRole === 'owner_admin' || currentRole === 'account_manager';
  const isAdmin = currentRole === 'owner_admin';
  const isReadOnly = currentRole === 'media_buyer';
  const availableWorkspaces = state.availableWorkspaces ?? [];

  const switchWorkspace = useCallback(
    (organizationId: string) => {
      onSwitchWorkspace?.(organizationId);
    },
    [onSwitchWorkspace]
  );

  const requireWritePermission = () => {
    if (!canWrite) {
      throw new Error('Read-Only Media Buyer accounts cannot create, modify, or delete workspace records.');
    }
  };

  const appendActivity = (
    prev: WorkspaceState,
    action: string,
    entityType: ActivityLogItem['entityType'],
    entityLabel: string
  ): ActivityLogItem[] => {
    const entry: ActivityLogItem = {
      id: createId('act'),
      action,
      entityType,
      entityLabel,
      actor: 'Claire Sutton',
      timestamp: nowTimestamp(),
    };
    return [entry, ...prev.activityLog].slice(0, 25);
  };

  

const addClient: WorkspaceContextValue['addClient'] = async (input) => {
  requireWritePermission();
  if (persistToSupabase) {
    const newClient = await createClientRecord(input);

    setState((prev) => ({
      ...prev,
      clients: [newClient, ...prev.clients],
      activityLog: appendActivity(
        prev,
        `Added brand client ${newClient.brandName}`,
        'client',
        newClient.brandName
      ),
    }));

    return newClient;
  }

  const newClient: Client = {
    ...input,
    id: createId('client'),
    createdAt: REFERENCE_TODAY,
  };

  setState((prev) => ({
    ...prev,
    clients: [newClient, ...prev.clients],
    activityLog: appendActivity(
      prev,
      `Added brand client ${newClient.brandName}`,
      'client',
      newClient.brandName
    ),
  }));

  return newClient;
};

const updateClient: WorkspaceContextValue['updateClient'] = async (id, patch) => {
  requireWritePermission();
  if (persistToSupabase) {
    const updatedClient = await updateClientRecord(id, patch);

    setState((prev) => {
      const target = prev.clients.find((c) => c.id === id);

      return {
        ...prev,
        clients: prev.clients.map((c) =>
          c.id === id ? updatedClient : c
        ),
        activityLog: target
          ? appendActivity(
              prev,
              `Updated client ${updatedClient.brandName}`,
              'client',
              updatedClient.brandName
            )
          : prev.activityLog,
      };
    });

    return;
  }

  setState((prev) => {
    const target = prev.clients.find((c) => c.id === id);
    const nextClients = prev.clients.map((c) =>
      c.id === id ? { ...c, ...patch } : c
    );

    return {
      ...prev,
      clients: nextClients,
      activityLog: target
        ? appendActivity(
            prev,
            `Updated client ${patch.brandName ?? target.brandName}`,
            'client',
            patch.brandName ?? target.brandName
          )
        : prev.activityLog,
    };
  });
};

const deleteClient: WorkspaceContextValue['deleteClient'] = async (id) => {
  requireWritePermission();
  if (persistToSupabase) {
    await deleteClientRecord(id);
  }

  setState((prev) => {
    const target = prev.clients.find((c) => c.id === id);

    return {
      ...prev,
      clients: prev.clients.filter((c) => c.id !== id),
      creators: prev.creators.map((cr) => ({
        ...cr,
        associatedClientIds: cr.associatedClientIds.filter(
          (clientId) => clientId !== id
        ),
      })),
      activityLog: target
        ? appendActivity(
            prev,
            `Removed brand client ${target.brandName}`,
            'client',
            target.brandName
          )
        : prev.activityLog,
    };
  });
};



  const addCreator: WorkspaceContextValue['addCreator'] = async (input) => {
    requireWritePermission();
    if (persistToSupabase) {
      const newCreator = await createCreatorRecord(input);
      setState((prev) => ({
        ...prev,
        creators: [newCreator, ...prev.creators],
        activityLog: appendActivity(
          prev,
          `Added creator ${newCreator.fullName}`,
          'creator',
          newCreator.fullName
        ),
      }));
      return newCreator;
    }

    const newCreator: Creator = {
      ...input,
      id: createId('creator'),
      createdAt: REFERENCE_TODAY,
    };
    setState((prev) => ({
      ...prev,
      creators: [newCreator, ...prev.creators],
      activityLog: appendActivity(prev, `Added creator ${newCreator.fullName}`, 'creator', newCreator.fullName),
    }));
    return newCreator;
  };

  const updateCreator: WorkspaceContextValue['updateCreator'] = async (id, patch) => {
    requireWritePermission();
    if (persistToSupabase) {
      const updatedCreator = await updateCreatorRecord(id, patch);
      setState((prev) => {
        const target = prev.creators.find((creator) => creator.id === id);
        return {
          ...prev,
          creators: prev.creators.map((creator) =>
            creator.id === id ? updatedCreator : creator
          ),
          activityLog: target
            ? appendActivity(
                prev,
                `Updated creator profile ${updatedCreator.fullName}`,
                'creator',
                updatedCreator.fullName
              )
            : prev.activityLog,
        };
      });
      return;
    }

    setState((prev) => {
      const target = prev.creators.find((c) => c.id === id);
      return {
        ...prev,
        creators: prev.creators.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        activityLog: target
          ? appendActivity(prev, `Updated creator profile ${patch.fullName ?? target.fullName}`, 'creator', patch.fullName ?? target.fullName)
          : prev.activityLog,
      };
    });
  };

  const deleteCreator: WorkspaceContextValue['deleteCreator'] = async (id) => {
    requireWritePermission();
    const target = state.creators.find((creator) => creator.id === id);
    if (!target) {
      throw new Error('Creator could not be found in this workspace.');
    }

    const hasRelatedRecords =
      state.contentAssets.some((asset) => asset.creatorId === id) ||
      state.usageRights.some((right) => right.creatorId === id) ||
      state.documents.some((document) => document.creatorId === id);

    if (hasRelatedRecords) {
      throw new Error(
        'This creator has associated content, usage rights, or documents. Remove or reassign those records before deleting the creator.'
      );
    }

    if (persistToSupabase) {
      await deleteCreatorRecord(id);
    }

    setState((prev) => ({
      ...prev,
      creators: prev.creators.filter((creator) => creator.id !== id),
      activityLog: appendActivity(
        prev,
        `Removed creator ${target.fullName}`,
        'creator',
        target.fullName
      ),
    }));
  };

  const addContentAsset: WorkspaceContextValue['addContentAsset'] = async (input) => {
    requireWritePermission();
    if (persistToSupabase) {
      const newAsset = await createContentAssetRecord(input);
      setState((prev) => ({
        ...prev,
        contentAssets: [newAsset, ...prev.contentAssets],
        activityLog: appendActivity(
          prev,
          `Registered content asset ${newAsset.title}`,
          'content',
          newAsset.title
        ),
      }));
      return newAsset;
    }

    const newAsset: ContentAsset = {
      ...input,
      id: createId('asset'),
      dateAdded: REFERENCE_TODAY,
    };
    setState((prev) => ({
      ...prev,
      contentAssets: [newAsset, ...prev.contentAssets],
      activityLog: appendActivity(prev, `Registered content asset ${newAsset.title}`, 'content', newAsset.title),
    }));
    return newAsset;
  };

  const updateContentAsset: WorkspaceContextValue['updateContentAsset'] = async (id, patch) => {
    requireWritePermission();
    if (persistToSupabase) {
      const updatedAsset = await updateContentAssetRecord(id, patch);
      setState((prev) => {
        const target = prev.contentAssets.find((asset) => asset.id === id);
        return {
          ...prev,
          contentAssets: prev.contentAssets.map((asset) =>
            asset.id === id ? updatedAsset : asset
          ),
          activityLog: target
            ? appendActivity(
                prev,
                `Updated content asset ${updatedAsset.title}`,
                'content',
                updatedAsset.title
              )
            : prev.activityLog,
        };
      });
      return;
    }

    setState((prev) => {
      const target = prev.contentAssets.find((a) => a.id === id);
      return {
        ...prev,
        contentAssets: prev.contentAssets.map((a) => (a.id === id ? { ...a, ...patch } : a)),
        activityLog: target
          ? appendActivity(prev, `Updated content asset ${patch.title ?? target.title}`, 'content', patch.title ?? target.title)
          : prev.activityLog,
      };
    });
  };

  const deleteContentAsset: WorkspaceContextValue['deleteContentAsset'] = async (id) => {
    requireWritePermission();
    const target = state.contentAssets.find((asset) => asset.id === id);
    if (!target) {
      throw new Error('Content asset could not be found in this workspace.');
    }

    const hasRelatedRecords =
      state.usageRights.some((right) => right.contentAssetId === id) ||
      state.campaigns.some((campaign) => campaign.selectedAssetIds.includes(id));

    if (hasRelatedRecords) {
      throw new Error(
        'This content asset is used by a usage-rights record or campaign. Remove those references before deleting the asset.'
      );
    }

    if (persistToSupabase) {
      await deleteContentAssetRecord(id);
    }

    setState((prev) => ({
      ...prev,
      contentAssets: prev.contentAssets.filter((asset) => asset.id !== id),
      activityLog: appendActivity(
        prev,
        `Removed content asset ${target.title}`,
        'content',
        target.title
      ),
    }));
  };

  const addUsageRight: WorkspaceContextValue['addUsageRight'] = async (input) => {
    requireWritePermission();
    const newRight = persistToSupabase
      ? await createUsageRightRecord(input)
      : {
          ...input,
          id: createId('right'),
          updatedAt: REFERENCE_TODAY,
        };
    setState((prev) => {
      const asset = prev.contentAssets.find((a) => a.id === newRight.contentAssetId);
      return {
        ...prev,
        usageRights: [newRight, ...prev.usageRights],
        activityLog: appendActivity(
          prev,
          `Recorded usage rights for ${asset?.title ?? 'content asset'}`,
          'right',
          asset?.title ?? newRight.permissionType
        ),
      };
    });
    if (persistToSupabase) void refreshPersistentNotifications();
    return newRight;
  };

  const updateUsageRight: WorkspaceContextValue['updateUsageRight'] = async (id, patch) => {
    requireWritePermission();
    const target = state.usageRights.find((right) => right.id === id);
    if (!target) throw new Error('Usage-rights record could not be found in this workspace.');
    const updatedRight = persistToSupabase
      ? await updateUsageRightRecord(id, patch)
      : { ...target, ...patch, updatedAt: REFERENCE_TODAY };

    setState((prev) => {
      const current = prev.usageRights.find((right) => right.id === id);
      const asset = prev.contentAssets.find((a) => a.id === updatedRight.contentAssetId);
      return {
        ...prev,
        usageRights: prev.usageRights.map((r) =>
          r.id === id ? updatedRight : r
        ),
        activityLog: current
          ? appendActivity(
              prev,
              `Updated usage rights for ${asset?.title ?? updatedRight.permissionType}`,
              'right',
              asset?.title ?? updatedRight.permissionType
            )
          : prev.activityLog,
      };
    });
    if (persistToSupabase) void refreshPersistentNotifications();
  };

  const deleteUsageRight: WorkspaceContextValue['deleteUsageRight'] = async (id) => {
    requireWritePermission();
    const target = state.usageRights.find((right) => right.id === id);
    if (!target) throw new Error('Usage-rights record could not be found in this workspace.');

    if (persistToSupabase) await deleteUsageRightRecord(id);

    setState((prev) => ({
      ...prev,
      usageRights: prev.usageRights.filter((right) => right.id !== id),
      activityLog: appendActivity(
        prev,
        `Removed usage rights for ${target.permissionType}`,
        'right',
        target.permissionType
      ),
    }));
    if (persistToSupabase) void refreshPersistentNotifications();
  };

  const getUsageRightVersions: WorkspaceContextValue['getUsageRightVersions'] = async (id) =>
    persistToSupabase ? getUsageRightVersionsRecord(id) : [];

  const addCampaign: WorkspaceContextValue['addCampaign'] = async (input) => {
    requireWritePermission();
    const newCampaign = persistToSupabase
      ? await createCampaignRecord(input)
      : { ...input, id: createId('camp') };
    setState((prev) => ({
      ...prev,
      campaigns: [newCampaign, ...prev.campaigns],
      activityLog: appendActivity(prev, `Created campaign ${newCampaign.name}`, 'campaign', newCampaign.name),
    }));
    return newCampaign;
  };

  const updateCampaign: WorkspaceContextValue['updateCampaign'] = async (id, patch) => {
    requireWritePermission();
    const target = state.campaigns.find((campaign) => campaign.id === id);
    if (!target) throw new Error('Campaign could not be found in this workspace.');

    const updatedCampaign = persistToSupabase
      ? await updateCampaignRecord(id, patch)
      : { ...target, ...patch };

    setState((prev) => {
      return {
        ...prev,
        campaigns: prev.campaigns.map((campaign) =>
          campaign.id === id ? updatedCampaign : campaign
        ),
        activityLog: appendActivity(
          prev,
          `Updated campaign ${updatedCampaign.name}`,
          'campaign',
          updatedCampaign.name
        ),
      };
    });
  };

  const deleteCampaign: WorkspaceContextValue['deleteCampaign'] = async (id) => {
    requireWritePermission();
    const target = state.campaigns.find((campaign) => campaign.id === id);
    if (!target) throw new Error('Campaign could not be found in this workspace.');

    if (persistToSupabase) await deleteCampaignRecord(id);

    setState((prev) => ({
      ...prev,
      campaigns: prev.campaigns.filter((campaign) => campaign.id !== id),
      activityLog: appendActivity(
        prev,
        `Deleted campaign ${target.name}`,
        'campaign',
        target.name
      ),
    }));
  };

  const addDocument: WorkspaceContextValue['addDocument'] = async (input, file) => {
    requireWritePermission();
    const newDoc = persistToSupabase
      ? await createDocumentRecord(input, file)
      : {
          ...input,
          id: createId('doc'),
          uploadedAt: REFERENCE_TODAY,
          storagePath: null,
        };
    setState((prev) => ({
      ...prev,
      documents: [newDoc, ...prev.documents],
      activityLog: appendActivity(prev, `Registered document ${newDoc.fileName}`, 'document', newDoc.title),
    }));
    return newDoc;
  };

  const getDocumentSignedUrl: WorkspaceContextValue['getDocumentSignedUrl'] = (
    id,
    download
  ) => {
    if (!persistToSupabase) {
      throw new Error('Document files are available only in the authenticated workspace.');
    }
    return getDocumentSignedUrlRecord(id, download);
  };

  const getDocumentAuditHistory: WorkspaceContextValue['getDocumentAuditHistory'] = (id) =>
    persistToSupabase ? getDocumentAuditHistoryRecord(id) : Promise.resolve([]);

  const deleteDocument: WorkspaceContextValue['deleteDocument'] = async (id) => {
    requireWritePermission();
    const target = state.documents.find((document) => document.id === id);
    if (!target) throw new Error('Document could not be found in this workspace.');
    if (
      state.usageRights.some(
        (right) => right.documentId === id || right.documentName === target.fileName
      )
    ) {
      throw new Error('This document is linked to usage rights. Unlink it before deleting.');
    }

    if (persistToSupabase) await deleteDocumentRecord(id);

    setState((prev) => ({
      ...prev,
      documents: prev.documents.filter((document) => document.id !== id),
      activityLog: appendActivity(
        prev,
        `Removed document ${target.fileName}`,
        'document',
        target.title
      ),
    }));
  };

  const updateSettings: WorkspaceContextValue['updateSettings'] = async (patch) => {
    if (!isAdmin) {
      throw new Error('Only an Owner / Admin can update workspace settings.');
    }
    if (persistToSupabase) {
      const savedSettings = await saveWorkspaceSettingsRecord({
        ...state.settings,
        ...patch,
      });
      setState((prev) => ({ ...prev, settings: savedSettings }));
      await refreshPersistentNotifications();
      return;
    }

    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  const resetWorkspaceData = () => {
    if (persistToSupabase) {
      throw new Error('Sample workspace data cannot be reset in an authenticated workspace.');
    }

    const fresh = storageService.resetWorkspace();
    setState(fresh);
  };

  const markNotificationRead: WorkspaceContextValue['markNotificationRead'] = async (
    id
  ) => {
    if (persistToSupabase) {
      try {
        await markUsageRightNotificationReadRecord(id);
        setPersistedNotifications((items) =>
          items.map((item) => (item.id === id ? { ...item, isRead: true } : item))
        );
        setNotificationError('');
      } catch (error) {
        setNotificationError(
          error instanceof Error ? error.message : 'Unable to mark the alert as read.'
        );
      }
      return;
    }

    setState((prev) => ({
      ...prev,
      readNotificationIds: prev.readNotificationIds.includes(id)
        ? prev.readNotificationIds
        : [...prev.readNotificationIds, id],
    }));
  };

  const markAllNotificationsRead: WorkspaceContextValue['markAllNotificationsRead'] =
    async () => {
    if (persistToSupabase) {
      try {
        await markAllUsageRightNotificationsReadRecord();
        setPersistedNotifications((items) =>
          items.map((item) => ({ ...item, isRead: true }))
        );
        setNotificationError('');
      } catch (error) {
        setNotificationError(
          error instanceof Error ? error.message : 'Unable to mark alerts as read.'
        );
      }
      return;
    }

    setState((prev) => ({
      ...prev,
      readNotificationIds: notifications.map((n) => n.id),
    }));
  };

  const localNotifications = useMemo<WorkspaceNotification[]>(() => {
    const items: WorkspaceNotification[] = [];
    const windowDays = state.settings.expiringSoonWindowDays;
    const today = getUTCISODate();

    for (const right of state.usageRights) {
      const effective = computeEffectiveStatus(right, windowDays, today);
      const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
      const client = state.clients.find((c) => c.id === right.clientId);
      const daysLeft = daysUntil(right.expirationDate, today);

      if (effective === 'Expired') {
        const id = `notif_exp_${right.id}`;
        items.push({
          id,
          category: 'expired',
          title: `Expired: ${asset?.title ?? 'Content asset'}`,
          description:
            daysLeft < 0
              ? `${client?.brandName ?? 'Client'} license expired ${Math.abs(daysLeft)} days ago. Pause paid placements.`
              : `${client?.brandName ?? 'Client'} license is marked expired. Pause paid placements.`,
          targetPage: 'expiring',
          isRead: state.readNotificationIds.includes(id),
        });
      } else if (effective === 'Expiring Soon') {
        const id = `notif_soon_${right.id}`;
        items.push({
          id,
          category: 'expiring_soon',
          title: `Expiring in ${daysLeft}d: ${asset?.title ?? 'Content asset'}`,
          description: `${client?.brandName ?? 'Client'} permission ends ${right.expirationDate}.`,
          targetPage: 'expiring',
          isRead: state.readNotificationIds.includes(id),
        });
      } else if (effective === 'Pending Approval') {
        const id = `notif_pend_${right.id}`;
        items.push({
          id,
          category: 'pending_approval',
          title: `Pending approval: ${asset?.title ?? 'Content asset'}`,
          description: `Signed agreement required before campaign launch for ${client?.brandName ?? 'client'}.`,
          targetPage: 'rights',
          isRead: state.readNotificationIds.includes(id),
        });
      }
    }

    return items;
  }, [state.usageRights, state.contentAssets, state.clients, state.settings.expiringSoonWindowDays, state.readNotificationIds]);

  const notifications = persistToSupabase
    ? persistedNotifications
    : localNotifications;

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const value: WorkspaceContextValue = {
    state,
    currentRole,
    canWrite,
    isAdmin,
    isReadOnly,
    isAuthenticatedWorkspace: persistToSupabase,
    availableWorkspaces,
    switchWorkspace,
    notifications,
    unreadCount,
    notificationsLoading,
    notificationError,
    markNotificationRead,
    markAllNotificationsRead,
    addClient,
    updateClient,
    deleteClient,
    addCreator,
    updateCreator,
    deleteCreator,
    addContentAsset,
    updateContentAsset,
    deleteContentAsset,
    addUsageRight,
    updateUsageRight,
    deleteUsageRight,
    getUsageRightVersions,
    addCampaign,
    updateCampaign,
    deleteCampaign,
    addDocument,
    getDocumentSignedUrl,
    getDocumentAuditHistory,
    deleteDocument,
    updateSettings,
    canResetSampleWorkspace: !persistToSupabase,
    resetWorkspaceData,
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}
