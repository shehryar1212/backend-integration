import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { WorkspaceState } from '../data/seedData';
import { storageService } from '../services/storageService';
import {
  ActivityLogItem,
  Campaign,
  Client,
  ContentAsset,
  Creator,
  DocumentRecord,
  UsageRight,
  WorkspaceSettings,
} from '../types/domain';
import { computeEffectiveStatus, daysUntil, REFERENCE_TODAY } from '../utils/rightsEngine';

export interface WorkspaceNotification {
  id: string;
  severity: 'expired' | 'expiring' | 'pending';
  title: string;
  description: string;
  targetPage: 'expiring' | 'rights' | 'campaigns';
  isRead: boolean;
}

interface WorkspaceContextValue {
  state: WorkspaceState;
  notifications: WorkspaceNotification[];
  unreadCount: number;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  // Clients
  addClient: (client: Omit<Client, 'id' | 'createdAt'>) => Client;
  updateClient: (id: string, patch: Partial<Client>) => void;
  deleteClient: (id: string) => void;
  // Creators
  addCreator: (creator: Omit<Creator, 'id' | 'createdAt'>) => Creator;
  updateCreator: (id: string, patch: Partial<Creator>) => void;
  // Content Assets
  addContentAsset: (asset: Omit<ContentAsset, 'id' | 'dateAdded'>) => ContentAsset;
  updateContentAsset: (id: string, patch: Partial<ContentAsset>) => void;
  // Usage Rights
  addUsageRight: (right: Omit<UsageRight, 'id' | 'updatedAt'>) => UsageRight;
  updateUsageRight: (id: string, patch: Partial<UsageRight>) => void;
  // Campaigns
  addCampaign: (campaign: Omit<Campaign, 'id'>) => Campaign;
  updateCampaign: (id: string, patch: Partial<Campaign>) => void;
  // Documents
  addDocument: (doc: Omit<DocumentRecord, 'id' | 'uploadedAt'>) => DocumentRecord;
  // Settings & Reset
  updateSettings: (patch: Partial<WorkspaceSettings>) => void;
  resetWorkspaceData: () => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function nowTimestamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${REFERENCE_TODAY} ${hh}:${mm}`;
}

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<WorkspaceState>(() => storageService.loadWorkspace());

  useEffect(() => {
    storageService.saveWorkspace(state);
  }, [state]);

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

  const addClient: WorkspaceContextValue['addClient'] = (input) => {
    const newClient: Client = {
      ...input,
      id: createId('client'),
      createdAt: REFERENCE_TODAY,
    };
    setState((prev) => ({
      ...prev,
      clients: [newClient, ...prev.clients],
      activityLog: appendActivity(prev, `Added brand client ${newClient.brandName}`, 'client', newClient.brandName),
    }));
    return newClient;
  };

  const updateClient: WorkspaceContextValue['updateClient'] = (id, patch) => {
    setState((prev) => {
      const target = prev.clients.find((c) => c.id === id);
      const nextClients = prev.clients.map((c) => (c.id === id ? { ...c, ...patch } : c));
      return {
        ...prev,
        clients: nextClients,
        activityLog: target
          ? appendActivity(prev, `Updated client ${patch.brandName ?? target.brandName}`, 'client', patch.brandName ?? target.brandName)
          : prev.activityLog,
      };
    });
  };

  const deleteClient: WorkspaceContextValue['deleteClient'] = (id) => {
    setState((prev) => {
      const target = prev.clients.find((c) => c.id === id);
      return {
        ...prev,
        clients: prev.clients.filter((c) => c.id !== id),
        creators: prev.creators.map((cr) => ({
          ...cr,
          associatedClientIds: cr.associatedClientIds.filter((cid) => cid !== id),
        })),
        activityLog: target
          ? appendActivity(prev, `Removed brand client ${target.brandName}`, 'client', target.brandName)
          : prev.activityLog,
      };
    });
  };

  const addCreator: WorkspaceContextValue['addCreator'] = (input) => {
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

  const updateCreator: WorkspaceContextValue['updateCreator'] = (id, patch) => {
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

  const addContentAsset: WorkspaceContextValue['addContentAsset'] = (input) => {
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

  const updateContentAsset: WorkspaceContextValue['updateContentAsset'] = (id, patch) => {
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

  const addUsageRight: WorkspaceContextValue['addUsageRight'] = (input) => {
    const newRight: UsageRight = {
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
    return newRight;
  };

  const updateUsageRight: WorkspaceContextValue['updateUsageRight'] = (id, patch) => {
    setState((prev) => {
      const target = prev.usageRights.find((r) => r.id === id);
      const asset = prev.contentAssets.find((a) => a.id === (patch.contentAssetId ?? target?.contentAssetId));
      return {
        ...prev,
        usageRights: prev.usageRights.map((r) =>
          r.id === id ? { ...r, ...patch, updatedAt: REFERENCE_TODAY } : r
        ),
        activityLog: target
          ? appendActivity(
              prev,
              `Updated usage rights for ${asset?.title ?? target.permissionType}`,
              'right',
              asset?.title ?? target.permissionType
            )
          : prev.activityLog,
      };
    });
  };

  const addCampaign: WorkspaceContextValue['addCampaign'] = (input) => {
    const newCampaign: Campaign = {
      ...input,
      id: createId('camp'),
    };
    setState((prev) => ({
      ...prev,
      campaigns: [newCampaign, ...prev.campaigns],
      activityLog: appendActivity(prev, `Created campaign ${newCampaign.name}`, 'campaign', newCampaign.name),
    }));
    return newCampaign;
  };

  const updateCampaign: WorkspaceContextValue['updateCampaign'] = (id, patch) => {
    setState((prev) => {
      const target = prev.campaigns.find((c) => c.id === id);
      return {
        ...prev,
        campaigns: prev.campaigns.map((c) => (c.id === id ? { ...c, ...patch } : c)),
        activityLog: target
          ? appendActivity(prev, `Updated campaign ${patch.name ?? target.name}`, 'campaign', patch.name ?? target.name)
          : prev.activityLog,
      };
    });
  };

  const addDocument: WorkspaceContextValue['addDocument'] = (input) => {
    const newDoc: DocumentRecord = {
      ...input,
      id: createId('doc'),
      uploadedAt: REFERENCE_TODAY,
    };
    setState((prev) => ({
      ...prev,
      documents: [newDoc, ...prev.documents],
      activityLog: appendActivity(prev, `Registered document ${newDoc.fileName}`, 'document', newDoc.title),
    }));
    return newDoc;
  };

  const updateSettings: WorkspaceContextValue['updateSettings'] = (patch) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }));
  };

  const resetWorkspaceData = () => {
    const fresh = storageService.resetWorkspace();
    setState(fresh);
  };

  const markNotificationRead = (id: string) => {
    setState((prev) => ({
      ...prev,
      readNotificationIds: prev.readNotificationIds.includes(id)
        ? prev.readNotificationIds
        : [...prev.readNotificationIds, id],
    }));
  };

  const markAllNotificationsRead = () => {
    setState((prev) => ({
      ...prev,
      readNotificationIds: notifications.map((n) => n.id),
    }));
  };

  const notifications = useMemo<WorkspaceNotification[]>(() => {
    const items: WorkspaceNotification[] = [];
    const windowDays = state.settings.expiringSoonWindowDays;

    for (const right of state.usageRights) {
      const effective = computeEffectiveStatus(right, windowDays, REFERENCE_TODAY);
      const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
      const client = state.clients.find((c) => c.id === right.clientId);
      const daysLeft = daysUntil(right.expirationDate, REFERENCE_TODAY);

      if (effective === 'Expired') {
        const id = `notif_exp_${right.id}`;
        items.push({
          id,
          severity: 'expired',
          title: `Expired: ${asset?.title ?? 'Content asset'}`,
          description: `${client?.brandName ?? 'Client'} license expired ${Math.abs(daysLeft)} days ago. Pause paid placements.`,
          targetPage: 'expiring',
          isRead: state.readNotificationIds.includes(id),
        });
      } else if (effective === 'Expiring Soon') {
        const id = `notif_soon_${right.id}`;
        items.push({
          id,
          severity: 'expiring',
          title: `Expiring in ${daysLeft}d: ${asset?.title ?? 'Content asset'}`,
          description: `${client?.brandName ?? 'Client'} permission ends ${right.expirationDate}.`,
          targetPage: 'expiring',
          isRead: state.readNotificationIds.includes(id),
        });
      } else if (effective === 'Pending Approval') {
        const id = `notif_pend_${right.id}`;
        items.push({
          id,
          severity: 'pending',
          title: `Pending approval: ${asset?.title ?? 'Content asset'}`,
          description: `Signed agreement required before campaign launch for ${client?.brandName ?? 'client'}.`,
          targetPage: 'rights',
          isRead: state.readNotificationIds.includes(id),
        });
      }
    }

    return items;
  }, [state.usageRights, state.contentAssets, state.clients, state.settings.expiringSoonWindowDays, state.readNotificationIds]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const value: WorkspaceContextValue = {
    state,
    notifications,
    unreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    addClient,
    updateClient,
    deleteClient,
    addCreator,
    updateCreator,
    addContentAsset,
    updateContentAsset,
    addUsageRight,
    updateUsageRight,
    addCampaign,
    updateCampaign,
    addDocument,
    updateSettings,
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
