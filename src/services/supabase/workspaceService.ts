
import { supabase } from '../../lib/supabaseClient';
import { WorkspaceState } from '../../data/seedData';
import {
  Campaign,
  CampaignStatus,
  Client,
  ContentAsset,
  Creator,
  DocumentRecord,
  DocumentAuditEntry,
  NotificationCategory,
  UsageRight,
  UsageRightVersion,
  WorkspaceNotification,
  WorkspaceRole,
  WorkspaceSettings,
  WorkspaceSummary,
} from '../../types/domain';
import {
  getActiveOrganizationId,
  listWorkspaceMembersRecord,
  normalizeWorkspaceRole,
  setActiveOrganizationId,
} from './teamService';
import {
  isValidISODate,
  RIGHTS_PLATFORMS,
  RIGHTS_TERRITORIES,
  RIGHTS_USAGE_TYPES,
  validateUsageRight,
} from '../../utils/rightsEngine';

const CAMPAIGN_STATUSES: CampaignStatus[] = [
  'Draft', 'Planning', 'Awaiting Approval', 'Ready to Launch', 'Scheduled',
  'Live', 'Paused', 'Completed', 'Cancelled', 'Archived',
];
const DOCUMENTS_BUCKET = 'creator-rights-documents';
const DOCUMENT_URL_TTL_SECONDS = 300;
const MAX_DOCUMENT_SIZE_BYTES = 25 * 1024 * 1024;
const DOCUMENT_MIME_TYPES: Record<string, string[]> = {
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  odt: ['application/vnd.oasis.opendocument.text'],
  rtf: ['application/rtf', 'text/rtf'],
  txt: ['text/plain'],
};

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function mapUsageRightRow(row: any): UsageRight {
  return {
    id: row.id ?? '',
    creatorId: row.creator_id ?? '',
    contentAssetId: row.content_asset_id ?? '',
    clientId: row.client_id ?? '',
    permissionType: row.permission_type ?? '',
    allowedPlatforms: row.allowed_platforms ?? [],
    usageTypes: row.usage_types ?? [],
    territory: row.territory ?? '',
    startDate: row.start_date ?? '',
    expirationDate: row.expiration_date ?? '',
    exclusivityTerms: row.exclusivity_terms ?? '',
    usageRestrictions: row.usage_restrictions ?? '',
    documentId: row.document_id ?? undefined,
    documentName: row.document_name ?? '',
    permissionEvidence: row.permission_evidence ?? '',
    internalNotes: row.internal_notes ?? '',
    updatedAt: row.updated_at ?? '',
  };
}

export function createEmptyWorkspace(agencyName = 'My Agency'): WorkspaceState {
  return {
    clients: [],
    creators: [],
    contentAssets: [],
    usageRights: [],
    campaigns: [],
    documents: [],
    activityLog: [],
    readNotificationIds: [],
    settings: {
      agencyName,
      workspaceRegion: 'United States',
      expiringSoonWindowDays: 30,
      defaultTerritory: 'Worldwide',
      clearanceStrictMode: true,
      emailRemindersEnabled: true,
      emailReminderRecipients: [],
    },
  };
}

export async function getCurrentOrganization(): Promise<{
  organizationId: string;
  organization: { id: string; name: string };
  userId: string;
  role: WorkspaceRole;
  availableWorkspaces: WorkspaceSummary[];
}> {
  const { data: userData, error: userError } =
    await supabase.auth.getUser();

  if (userError) throw userError;
  if (!userData.user) throw new Error('You are not signed in.');

  let membershipsData: any[] | null = null;
  const primaryQuery = await supabase
    .from('memberships')
    .select('organization_id, role, organizations(id, name)')
    .eq('user_id', userData.user.id);

  if (primaryQuery.error) {
    const missingRoleColumn =
      primaryQuery.error.code === '42703' ||
      /column.*role/i.test(primaryQuery.error.message ?? '');
    if (!missingRoleColumn) {
      throw primaryQuery.error;
    }

    const fallbackQuery = await supabase
      .from('memberships')
      .select('organization_id, organizations(id, name)')
      .eq('user_id', userData.user.id);

    if (fallbackQuery.error) throw fallbackQuery.error;
    membershipsData = fallbackQuery.data;
  } else {
    membershipsData = primaryQuery.data;
  }

  if (!membershipsData || membershipsData.length === 0) {
    throw new Error('No agency workspace is linked to this account.');
  }

  const availableWorkspaces: WorkspaceSummary[] = membershipsData.map((row: any) => ({
    organizationId: row.organization_id,
    name: (row.organizations as { id: string; name: string } | null)?.name ?? 'Agency Workspace',
    role: normalizeWorkspaceRole(row.role),
  }));

  const preferredOrgId = getActiveOrganizationId();
  const membership =
    membershipsData.find((row: any) => row.organization_id === preferredOrgId) ??
    membershipsData[0];

  setActiveOrganizationId(membership.organization_id);

  return {
    organizationId: membership.organization_id,
    organization: membership.organizations as unknown as {
      id: string;
      name: string;
    },
    userId: userData.user.id,
    role: normalizeWorkspaceRole(membership.role),
    availableWorkspaces,
  };
}

export async function loadWorkspace(): Promise<WorkspaceState> {
  const { organizationId, organization, role, availableWorkspaces } =
    await getCurrentOrganization();

  const [
    clientsResult,
    creatorsResult,
    creatorClientsResult,
    assetsResult,
    rightsResult,
    campaignsResult,
    campaignAssetsResult,
    documentsResult,
    activityResult,
    settingsResult,
    membersResult,
  ] = await Promise.all([
    supabase.from('clients').select('*').eq('organization_id', organizationId),
    supabase.from('creators').select('*').eq('organization_id', organizationId),
    supabase.from('creator_clients').select('*').eq('organization_id', organizationId),
    supabase.from('content_assets').select('*').eq('organization_id', organizationId),
    supabase.from('usage_rights').select('*').eq('organization_id', organizationId),
    supabase.from('campaigns').select('*').eq('organization_id', organizationId),
    supabase.from('campaign_assets').select('*').eq('organization_id', organizationId),
    supabase.from('documents').select('*').eq('organization_id', organizationId),
    supabase.from('audit_logs').select('*').eq('organization_id', organizationId)
      .order('created_at', { ascending: false }).limit(25),
    supabase.from('workspace_settings').select('*')
      .eq('organization_id', organizationId).maybeSingle(),
    listWorkspaceMembersRecord(organizationId).catch(() => ({
      members: [],
      schemaReady: false,
    })),
  ]);

  const results = [
    clientsResult,
    creatorsResult,
    creatorClientsResult,
    assetsResult,
    rightsResult,
    campaignsResult,
    campaignAssetsResult,
    documentsResult,
    activityResult,
    settingsResult,
  ];

  const failed = results.find((result) => result.error);
  if (failed?.error) throw failed.error;

  const clients = clientsResult.data ?? [];
  const creators = creatorsResult.data ?? [];
  const creatorClients = creatorClientsResult.data ?? [];
  const assets = assetsResult.data ?? [];
  const rights = rightsResult.data ?? [];
  const campaigns = campaignsResult.data ?? [];
  const campaignAssets = campaignAssetsResult.data ?? [];
  const documents = documentsResult.data ?? [];
  const activity = activityResult.data ?? [];
  const settings = settingsResult.data;

  const creatorClientMap = new Map<string, string[]>();

  for (const relation of creatorClients) {
    const existing = creatorClientMap.get(relation.creator_id) ?? [];
    existing.push(relation.client_id);
    creatorClientMap.set(relation.creator_id, existing);
  }

  const campaignAssetMap = new Map<string, string[]>();

  for (const relation of campaignAssets) {
    const existing = campaignAssetMap.get(relation.campaign_id) ?? [];
    existing.push(relation.content_asset_id);
    campaignAssetMap.set(relation.campaign_id, existing);
  }

const workspace: WorkspaceState = createEmptyWorkspace(organization.name);
  workspace.clients = clients.map((row): Client => ({
    id: row.id,
    brandName: row.brand_name,
    website: row.website ?? '',
    industry: row.industry ?? '',
    primaryMarket: row.primary_market ?? '',
    contactName: row.contact_name ?? '',
    contactEmail: row.contact_email ?? '',
    notes: row.notes ?? '',
    createdAt: row.created_at?.slice(0, 10) ?? today(),
  }));

  workspace.creators = creators.map((row): Creator => ({
    id: row.id,
    fullName: row.full_name,
    email: row.email ?? '',
    socialHandles: row.social_handles ?? {},
    primaryPlatform: row.primary_platform ?? 'Instagram',
    country: row.country ?? 'United States',
    associatedClientIds: creatorClientMap.get(row.id) ?? [],
    notes: row.notes ?? '',
    createdAt: row.created_at?.slice(0, 10) ?? today(),
  }));

  workspace.contentAssets = assets.map((row): ContentAsset => ({
    id: row.id,
    title: row.title,
    creatorId: row.creator_id,
    clientId: row.client_id ?? '',
    platform: row.platform ?? 'Instagram',
    contentUrl: row.content_url ?? '',
    contentType: row.content_type ?? 'video',
    thumbnailUrl: row.thumbnail_url ?? undefined,
    dateAdded: row.date_added ?? today(),
    durationOrFormat: row.duration_or_format ?? undefined,
  }));

  workspace.usageRights = rights.map(mapUsageRightRow);

  workspace.campaigns = campaigns.map((row): Campaign => ({
    id: row.id,
    name: row.name,
    clientId: row.client_id,
    startDate: row.start_date,
    endDate: row.end_date,
    intendedPlatforms: row.intended_platforms ?? [],
    intendedUsageTypes: row.intended_usage_types ?? [],
    targetTerritory: row.target_territory ?? 'Worldwide',
    selectedAssetIds: campaignAssetMap.get(row.id) ?? [],
    status: row.status ?? 'Draft',
    notes: row.notes ?? '',
  }));

  workspace.documents = documents.map(mapDocumentRow);

  const memberNameMap = new Map(
    membersResult.members.map((member) => [member.userId, member.fullName])
  );

  workspace.activityLog = activity.map((row) => ({
    id: row.id,
    action: row.action,
    entityType: row.entity_type ?? 'client',
    entityLabel: row.entity_label ?? '',
    actor:
      (row.actor_id ? memberNameMap.get(row.actor_id) : undefined) ??
      'Workspace member',
    timestamp: row.created_at ?? new Date().toISOString(),
  }));

  workspace.settings = {
    agencyName: settings?.agency_name ?? organization.name,
    workspaceRegion: settings?.workspace_region ?? 'United States',
    expiringSoonWindowDays: settings?.expiring_soon_window_days ?? 30,
    defaultTerritory: settings?.default_territory ?? 'Worldwide',
    clearanceStrictMode: settings?.clearance_strict_mode ?? true,
    emailRemindersEnabled: settings?.email_reminders_enabled ?? true,
    emailReminderRecipients: settings?.email_reminder_recipients ?? [],
  } as WorkspaceSettings;

  workspace.currentRole = role;
  workspace.availableWorkspaces = availableWorkspaces;

  return workspace;
}

export async function saveWorkspaceSettingsRecord(
  settings: WorkspaceSettings
): Promise<WorkspaceSettings> {
  if (
    !Number.isInteger(settings.expiringSoonWindowDays) ||
    settings.expiringSoonWindowDays < 7 ||
    settings.expiringSoonWindowDays > 90
  ) {
    throw new Error('Expiring Soon Threshold must be a whole number from 7 to 90.');
  }

  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase
    .from('workspace_settings')
    .upsert(
      {
        organization_id: organizationId,
        agency_name: settings.agencyName,
        workspace_region: settings.workspaceRegion,
        expiring_soon_window_days: settings.expiringSoonWindowDays,
        default_territory: settings.defaultTerritory,
        clearance_strict_mode: settings.clearanceStrictMode,
        email_reminders_enabled: settings.emailRemindersEnabled,
        email_reminder_recipients: settings.emailReminderRecipients,
      },
      { onConflict: 'organization_id' }
    )
    .select('*')
    .single();

  if (error) throw error;

  return {
    agencyName: data.agency_name ?? settings.agencyName,
    workspaceRegion: data.workspace_region ?? settings.workspaceRegion,
    expiringSoonWindowDays:
      data.expiring_soon_window_days ?? settings.expiringSoonWindowDays,
    defaultTerritory: data.default_territory ?? settings.defaultTerritory,
    clearanceStrictMode:
      data.clearance_strict_mode ?? settings.clearanceStrictMode,
    emailRemindersEnabled:
      data.email_reminders_enabled ?? settings.emailRemindersEnabled,
    emailReminderRecipients:
      data.email_reminder_recipients ?? settings.emailReminderRecipients,
  } as WorkspaceSettings;
}

type ClientInput = Omit<Client, 'id' | 'createdAt'>;

function mapClientRow(row: any): Client {
  return {
    id: row.id,
    brandName: row.brand_name,
    website: row.website ?? '',
    industry: row.industry ?? '',
    primaryMarket: row.primary_market ?? '',
    contactName: row.contact_name ?? '',
    contactEmail: row.contact_email ?? '',
    notes: row.notes ?? '',
    createdAt: row.created_at?.slice(0, 10) ?? today(),
  };
}

export async function createClientRecord(input: ClientInput): Promise<Client> {
  const { organizationId } = await getCurrentOrganization();

  const { data, error } = await supabase
    .from('clients')
    .insert({
      organization_id: organizationId,
      brand_name: input.brandName,
      website: input.website || null,
      industry: input.industry || null,
      primary_market: input.primaryMarket || null,
      contact_name: input.contactName || null,
      contact_email: input.contactEmail || null,
      notes: input.notes || null,
    })
    .select('*')
    .single();

  if (error) throw error;

  return mapClientRow(data);
}

export async function updateClientRecord(
  id: string,
  patch: Partial<Client>
): Promise<Client> {
  const { organizationId } = await getCurrentOrganization();

  const dbPatch: Record<string, unknown> = {};

  if ('brandName' in patch) dbPatch.brand_name = patch.brandName;
  if ('website' in patch) dbPatch.website = patch.website || null;
  if ('industry' in patch) dbPatch.industry = patch.industry || null;
  if ('primaryMarket' in patch) dbPatch.primary_market = patch.primaryMarket || null;
  if ('contactName' in patch) dbPatch.contact_name = patch.contactName || null;
  if ('contactEmail' in patch) dbPatch.contact_email = patch.contactEmail || null;
  if ('notes' in patch) dbPatch.notes = patch.notes || null;

  const { data, error } = await supabase
    .from('clients')
    .update(dbPatch)
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select('*')
    .single();

  if (error) throw error;

  return mapClientRow(data);
}

export async function deleteClientRecord(id: string): Promise<void> {
  const { organizationId } = await getCurrentOrganization();
  const [portalInvite, draftReview, campaignApproval] = await Promise.all([
    supabase.from('client_portal_invites').select('id').eq('organization_id', organizationId).eq('client_id', id).limit(1).maybeSingle(),
    supabase.from('client_draft_review_requests').select('id').eq('organization_id', organizationId).eq('client_id', id).limit(1).maybeSingle(),
    supabase.from('client_campaign_approval_requests').select('id').eq('organization_id', organizationId).eq('client_id', id).limit(1).maybeSingle(),
  ]);
  if (portalInvite.error) throw portalInvite.error;
  if (draftReview.error) throw draftReview.error;
  if (campaignApproval.error) throw campaignApproval.error;
  if (portalInvite.data || draftReview.data || campaignApproval.data) {
    throw new Error('This client has portal or approval history and cannot be deleted. Keep the client record to preserve that history.');
  }

  const { data, error } = await supabase
    .from('clients')
    .delete()
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw new Error(
      'Client could not be deleted. It may no longer exist or you may not have permission.'
    );
  }
}

type CreatorInput = Omit<Creator, 'id' | 'createdAt'>;

function mapCreatorRow(row: any, associatedClientIds: string[]): Creator {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email ?? '',
    socialHandles: row.social_handles ?? {},
    primaryPlatform: row.primary_platform ?? 'Instagram',
    country: row.country ?? 'United States',
    associatedClientIds,
    notes: row.notes ?? '',
    createdAt: row.created_at?.slice(0, 10) ?? today(),
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return 'Unknown error';
}

async function getCreatorClientIds(
  creatorId: string,
  organizationId: string
): Promise<string[]> {
  const { data, error } = await supabase
    .from('creator_clients')
    .select('client_id')
    .eq('organization_id', organizationId)
    .eq('creator_id', creatorId);

  if (error) throw error;

  return (data ?? []).map((row) => row.client_id);
}

async function insertCreatorClientLinks(
  creatorId: string,
  organizationId: string,
  clientIds: string[]
): Promise<void> {
  if (clientIds.length === 0) return;

  const { error } = await supabase.from('creator_clients').insert(
    clientIds.map((clientId) => ({
      organization_id: organizationId,
      creator_id: creatorId,
      client_id: clientId,
    }))
  );

  if (error) throw error;
}

async function replaceCreatorClientIds(
  creatorId: string,
  organizationId: string,
  clientIds: string[]
): Promise<void> {
  const currentIds = await getCreatorClientIds(creatorId, organizationId);
  const nextIds = [...new Set(clientIds)];
  const removedIds = currentIds.filter((id) => !nextIds.includes(id));
  const addedIds = nextIds.filter((id) => !currentIds.includes(id));
  let deletedIds: string[] = [];

  if (removedIds.length > 0) {
    const { data, error } = await supabase
      .from('creator_clients')
      .delete()
      .eq('organization_id', organizationId)
      .eq('creator_id', creatorId)
      .in('client_id', removedIds)
      .select('client_id');

    if (error) throw error;

    deletedIds = (data ?? []).map((row) => row.client_id);
    if (deletedIds.length !== removedIds.length) {
      try {
        await insertCreatorClientLinks(creatorId, organizationId, deletedIds);
      } catch (rollbackError) {
        throw new Error(
          `Some client assignments could not be removed. Restoring them also failed: ${errorMessage(rollbackError)}`
        );
      }
      throw new Error('One or more client assignments could not be removed.');
    }
  }

  try {
    await insertCreatorClientLinks(creatorId, organizationId, addedIds);
  } catch (error) {
    try {
      await insertCreatorClientLinks(creatorId, organizationId, deletedIds);
    } catch (rollbackError) {
      throw new Error(
        `${errorMessage(error)} Restoring previous client assignments also failed: ${errorMessage(rollbackError)}`
      );
    }
    throw error;
  }
}

export async function createCreatorRecord(input: CreatorInput): Promise<Creator> {
  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase
    .from('creators')
    .insert({
      organization_id: organizationId,
      full_name: input.fullName,
      email: input.email || null,
      social_handles: input.socialHandles,
      primary_platform: input.primaryPlatform,
      country: input.country,
      notes: input.notes || null,
    })
    .select('*')
    .single();

  if (error) throw error;

  try {
    await replaceCreatorClientIds(
      data.id,
      organizationId,
      input.associatedClientIds
    );
  } catch (assignmentError) {
    const { data: deletedCreator, error: cleanupError } = await supabase
      .from('creators')
      .delete()
      .eq('id', data.id)
      .eq('organization_id', organizationId)
      .select('id')
      .maybeSingle();

    if (cleanupError || !deletedCreator) {
      throw new Error(
        `Could not save creator client assignments: ${errorMessage(assignmentError)}. Removing the incomplete creator record also failed: ${errorMessage(cleanupError ?? 'No row was deleted')}`
      );
    }

    throw assignmentError;
  }

  return mapCreatorRow(data, [...new Set(input.associatedClientIds)]);
}

export async function updateCreatorRecord(
  id: string,
  patch: Partial<Creator>
): Promise<Creator> {
  const { organizationId } = await getCurrentOrganization();
  const { data: currentRow, error: currentError } = await supabase
    .from('creators')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (currentError) throw currentError;
  if (!currentRow) {
    throw new Error('Creator could not be found or you do not have permission to update it.');
  }

  const currentClientIds = await getCreatorClientIds(id, organizationId);
  const dbPatch: Record<string, unknown> = {};

  if ('fullName' in patch) dbPatch.full_name = patch.fullName;
  if ('email' in patch) dbPatch.email = patch.email || null;
  if ('socialHandles' in patch) dbPatch.social_handles = patch.socialHandles ?? {};
  if ('primaryPlatform' in patch) dbPatch.primary_platform = patch.primaryPlatform;
  if ('country' in patch) dbPatch.country = patch.country;
  if ('notes' in patch) dbPatch.notes = patch.notes || null;

  const nextClientIds = patch.associatedClientIds ?? currentClientIds;
  const updatesAssociations = 'associatedClientIds' in patch;
  let associationsUpdated = false;
  let updatedRow = currentRow;

  try {
    if (updatesAssociations) {
      await replaceCreatorClientIds(id, organizationId, nextClientIds);
      associationsUpdated = true;
    }

    if (Object.keys(dbPatch).length > 0) {
      const { data, error } = await supabase
        .from('creators')
        .update(dbPatch)
        .eq('id', id)
        .eq('organization_id', organizationId)
        .select('*')
        .maybeSingle();

      if (error) throw error;
      if (!data) {
        throw new Error('Creator could not be updated or you do not have permission.');
      }
      updatedRow = data;
    }
  } catch (error) {
    if (associationsUpdated) {
      try {
        await replaceCreatorClientIds(id, organizationId, currentClientIds);
      } catch (rollbackError) {
        throw new Error(
          `${errorMessage(error)} Restoring previous client assignments also failed: ${errorMessage(rollbackError)}`
        );
      }
    }
    throw error;
  }

  return mapCreatorRow(updatedRow, [...new Set(nextClientIds)]);
}

export async function deleteCreatorRecord(id: string): Promise<void> {
  const { organizationId } = await getCurrentOrganization();
  const currentClientIds = await getCreatorClientIds(id, organizationId);

  await replaceCreatorClientIds(id, organizationId, []);

  const { data, error } = await supabase
    .from('creators')
    .delete()
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select('id')
    .maybeSingle();

  if (error || !data) {
    try {
      await insertCreatorClientLinks(id, organizationId, currentClientIds);
    } catch (rollbackError) {
      throw new Error(
        `${errorMessage(error ?? 'Creator was not deleted')}. Restoring client assignments also failed: ${errorMessage(rollbackError)}`
      );
    }

    if (error) throw error;
    throw new Error('Creator could not be deleted or you do not have permission.');
  }
}

type ContentAssetInput = Omit<ContentAsset, 'id' | 'dateAdded'>;

function mapContentAssetRow(row: any): ContentAsset {
  return {
    id: row.id,
    title: row.title,
    creatorId: row.creator_id,
    clientId: row.client_id ?? '',
    platform: row.platform ?? 'Instagram',
    contentUrl: row.content_url ?? '',
    contentType: row.content_type ?? 'video',
    thumbnailUrl: row.thumbnail_url ?? undefined,
    dateAdded: row.date_added ?? today(),
    durationOrFormat: row.duration_or_format ?? undefined,
  };
}

async function validateContentAssetAssociations(
  creatorId: string,
  clientId: string,
  organizationId: string
): Promise<void> {
  const { data: creator, error: creatorError } = await supabase
    .from('creators')
    .select('id')
    .eq('id', creatorId)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (creatorError) throw creatorError;
  if (!creator) {
    throw new Error('Select a creator from your agency workspace.');
  }

  if (clientId) {
    const { data: client, error: clientError } = await supabase
      .from('clients')
      .select('id')
      .eq('id', clientId)
      .eq('organization_id', organizationId)
      .maybeSingle();

    if (clientError) throw clientError;
    if (!client) {
      throw new Error('Select a client from your agency workspace.');
    }
  }
}

export async function createContentAssetRecord(
  input: ContentAssetInput
): Promise<ContentAsset> {
  const { organizationId } = await getCurrentOrganization();
  await validateContentAssetAssociations(
    input.creatorId,
    input.clientId,
    organizationId
  );

  const { data, error } = await supabase
    .from('content_assets')
    .insert({
      organization_id: organizationId,
      title: input.title,
      creator_id: input.creatorId,
      client_id: input.clientId || null,
      platform: input.platform,
      content_url: input.contentUrl,
      content_type: input.contentType,
      thumbnail_url: input.thumbnailUrl || null,
      date_added: today(),
      duration_or_format: input.durationOrFormat || null,
    })
    .select('*')
    .single();

  if (error) throw error;

  return mapContentAssetRow(data);
}

export async function updateContentAssetRecord(
  id: string,
  patch: Partial<ContentAsset>
): Promise<ContentAsset> {
  const { organizationId } = await getCurrentOrganization();
  const { data: currentRow, error: currentError } = await supabase
    .from('content_assets')
    .select('*')
    .eq('id', id)
    .eq('organization_id', organizationId)
    .maybeSingle();

  if (currentError) throw currentError;
  if (!currentRow) {
    throw new Error('Content asset could not be found or you do not have permission to update it.');
  }

  const creatorId = patch.creatorId ?? currentRow.creator_id;
  const clientId = patch.clientId ?? currentRow.client_id ?? '';
  await validateContentAssetAssociations(creatorId, clientId, organizationId);

  const dbPatch: Record<string, unknown> = {};
  if ('title' in patch) dbPatch.title = patch.title;
  if ('creatorId' in patch) dbPatch.creator_id = patch.creatorId;
  if ('clientId' in patch) dbPatch.client_id = patch.clientId || null;
  if ('platform' in patch) dbPatch.platform = patch.platform;
  if ('contentUrl' in patch) dbPatch.content_url = patch.contentUrl;
  if ('contentType' in patch) dbPatch.content_type = patch.contentType;
  if ('thumbnailUrl' in patch) dbPatch.thumbnail_url = patch.thumbnailUrl || null;
  if ('durationOrFormat' in patch) {
    dbPatch.duration_or_format = patch.durationOrFormat || null;
  }

  if (Object.keys(dbPatch).length === 0) {
    return mapContentAssetRow(currentRow);
  }

  const { data, error } = await supabase
    .from('content_assets')
    .update(dbPatch)
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw new Error('Content asset could not be updated or you do not have permission.');
  }

  return mapContentAssetRow(data);
}

export async function deleteContentAssetRecord(id: string): Promise<void> {
  const { organizationId } = await getCurrentOrganization();
  const [rightsResult, campaignAssetsResult, sparkCodesResult, finalSubmissionsResult] = await Promise.all([
    supabase
      .from('usage_rights')
      .select('content_asset_id')
      .eq('organization_id', organizationId)
      .eq('content_asset_id', id)
      .limit(1),
    supabase
      .from('campaign_assets')
      .select('content_asset_id')
      .eq('organization_id', organizationId)
      .eq('content_asset_id', id)
      .limit(1),
    supabase
      .from('spark_codes')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('content_asset_id', id)
      .limit(1),
    supabase
      .from('creator_final_submissions')
      .select('id')
      .eq('content_asset_id', id)
      .limit(1),
  ]);

  if (rightsResult.error) throw rightsResult.error;
  if (campaignAssetsResult.error) throw campaignAssetsResult.error;
  if (sparkCodesResult.error) throw sparkCodesResult.error;
  if (finalSubmissionsResult.error) throw finalSubmissionsResult.error;
  if (
    (rightsResult.data?.length ?? 0) > 0 ||
    (campaignAssetsResult.data?.length ?? 0) > 0 ||
    (sparkCodesResult.data?.length ?? 0) > 0 ||
    (finalSubmissionsResult.data?.length ?? 0) > 0
  ) {
    const references = [];
    if ((rightsResult.data?.length ?? 0) > 0) references.push('usage rights');
    if ((campaignAssetsResult.data?.length ?? 0) > 0) references.push('campaigns');
    if ((sparkCodesResult.data?.length ?? 0) > 0) references.push('Spark Codes');
    if ((finalSubmissionsResult.data?.length ?? 0) > 0) references.push('creator final submissions');
    throw new Error(
      `This content asset is referenced by ${references.join(' and ')}. Remove those references before deleting it.`
    );
  }

  const { data, error } = await supabase
    .from('content_assets')
    .delete()
    .eq('id', id)
    .eq('organization_id', organizationId)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw new Error('Content asset could not be deleted or you do not have permission.');
  }
}

type UsageRightInput = Omit<UsageRight, 'id' | 'updatedAt'>;

function usageRightDatabasePayload(right: UsageRightInput | UsageRight): Record<string, unknown> {
  return {
    creator_id: right.creatorId,
    content_asset_id: right.contentAssetId,
    client_id: right.clientId,
    permission_type: right.permissionType.trim(),
    allowed_platforms: right.allowedPlatforms,
    usage_types: right.usageTypes,
    territory: right.territory,
    start_date: right.startDate,
    expiration_date: right.expirationDate,
    exclusivity_terms: right.exclusivityTerms.trim() || null,
    usage_restrictions: right.usageRestrictions.trim() || null,
    document_id: right.documentId || null,
    document_name: right.documentName.trim() || null,
    permission_evidence: right.permissionEvidence.trim() || null,
    internal_notes: right.internalNotes.trim() || null,
  };
}

function validateUsageRightOrThrow(right: Partial<UsageRight>): void {
  const validationErrors = validateUsageRight(right);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors[0]);
  }
}

async function validateUsageRightAssociations(
  right: UsageRightInput | UsageRight,
  organizationId: string
): Promise<void> {
  const [creatorResult, assetResult, clientResult] = await Promise.all([
    supabase
      .from('creators')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('id', right.creatorId)
      .maybeSingle(),
    supabase
      .from('content_assets')
      .select('id, creator_id, client_id')
      .eq('organization_id', organizationId)
      .eq('id', right.contentAssetId)
      .maybeSingle(),
    supabase
      .from('clients')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('id', right.clientId)
      .maybeSingle(),
  ]);

  if (creatorResult.error) throw creatorResult.error;
  if (assetResult.error) throw assetResult.error;
  if (clientResult.error) throw clientResult.error;
  if (!creatorResult.data) throw new Error('Select a creator from this organization.');
  if (!assetResult.data) throw new Error('Select a content asset from this organization.');
  if (!clientResult.data) throw new Error('Select a client from this organization.');
  if (assetResult.data.creator_id !== right.creatorId) {
    throw new Error('The selected creator does not match the creator assigned to this asset.');
  }
  if (assetResult.data.client_id && assetResult.data.client_id !== right.clientId) {
    throw new Error('The selected client does not match the client assigned to this asset.');
  }

  if (right.documentId) {
    const { data: document, error: documentError } = await supabase
      .from('documents')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('id', right.documentId)
      .maybeSingle();

    if (documentError) throw documentError;
    if (!document) throw new Error('The linked document is not available in this organization.');
  }
}

export async function createUsageRightRecord(input: UsageRightInput): Promise<UsageRight> {
  validateUsageRightOrThrow(input);
  const { organizationId } = await getCurrentOrganization();
  await validateUsageRightAssociations(input, organizationId);

  const { data, error } = await supabase
    .from('usage_rights')
    .insert({
      organization_id: organizationId,
      ...usageRightDatabasePayload(input),
    })
    .select('*')
    .single();

  if (error) throw error;
  return mapUsageRightRow(data);
}

export async function updateUsageRightRecord(
  id: string,
  patch: Partial<UsageRight>
): Promise<UsageRight> {
  const { organizationId } = await getCurrentOrganization();
  const { data: currentRow, error: currentError } = await supabase
    .from('usage_rights')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('id', id)
    .maybeSingle();

  if (currentError) throw currentError;
  if (!currentRow) {
    throw new Error('Usage-rights record could not be found or you do not have permission to update it.');
  }

  const updatedRight: UsageRight = { ...mapUsageRightRow(currentRow), ...patch };
  validateUsageRightOrThrow(updatedRight);
  await validateUsageRightAssociations(updatedRight, organizationId);

  const { data, error } = await supabase
    .rpc('update_usage_right_with_version', {
      p_usage_right_id: id,
      p_organization_id: organizationId,
      p_patch: usageRightDatabasePayload(updatedRight),
    })
    .maybeSingle();

  if (error) {
    if (error.code === 'PGRST202' || error.code === '42883') {
      throw new Error(
        'Versioned rights editing is not enabled in Supabase yet. Apply the migration that defines update_usage_right_with_version, then retry.'
      );
    }
    throw error;
  }
  if (!data) {
    throw new Error('Usage-rights record was not updated. It may have been removed or access denied.');
  }

  return mapUsageRightRow(data);
}

export async function deleteUsageRightRecord(id: string): Promise<void> {
  const { organizationId } = await getCurrentOrganization();
  const [versions, approvalRequests, sparkCodes] = await Promise.all([
    supabase.from('rights_versions').select('id').eq('usage_right_id', id).limit(1).maybeSingle(),
    supabase.from('creator_approval_requests').select('id').eq('organization_id', organizationId).eq('usage_right_id', id).limit(1).maybeSingle(),
    supabase.from('spark_codes').select('id').eq('organization_id', organizationId).eq('usage_right_id', id).limit(1).maybeSingle(),
  ]);
  if (versions.error) throw versions.error;
  if (approvalRequests.error) throw approvalRequests.error;
  if (sparkCodes.error) throw sparkCodes.error;
  if (versions.data || approvalRequests.data || sparkCodes.data) {
    throw new Error('This usage-rights record has version, creator approval or Spark Code history and cannot be deleted.');
  }

  const { data, error } = await supabase
    .from('usage_rights')
    .delete()
    .eq('organization_id', organizationId)
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw new Error('Usage-rights record could not be deleted or you do not have permission.');
  }
}

export async function getUsageRightVersionsRecord(
  usageRightId: string
): Promise<UsageRightVersion[]> {
  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase
    .from('rights_versions')
    .select('id, usage_right_id, snapshot, created_at, created_by')
    .eq('organization_id', organizationId)
    .eq('usage_right_id', usageRightId)
    .order('created_at', { ascending: false });

  if (error) throw error;

  return (data ?? []).map((row): UsageRightVersion => ({
    id: row.id,
    usageRightId: row.usage_right_id,
    snapshot: mapUsageRightRow(row.snapshot),
    createdAt: row.created_at,
    createdBy: row.created_by ?? '',
  }));
}

type CampaignInput = Omit<Campaign, 'id'>;

function mapCampaignRow(row: any, selectedAssetIds: string[]): Campaign {
  return {
    id: row.id,
    name: row.name,
    clientId: row.client_id,
    startDate: row.start_date,
    endDate: row.end_date,
    intendedPlatforms: row.intended_platforms ?? [],
    intendedUsageTypes: row.intended_usage_types ?? [],
    targetTerritory: row.target_territory ?? 'Worldwide',
    selectedAssetIds,
    status: row.status ?? 'Draft',
    notes: row.notes ?? '',
  };
}

function campaignDatabasePayload(campaign: CampaignInput): Record<string, unknown> {
  return {
    name: campaign.name.trim(),
    client_id: campaign.clientId,
    start_date: campaign.startDate,
    end_date: campaign.endDate,
    intended_platforms: campaign.intendedPlatforms,
    intended_usage_types: campaign.intendedUsageTypes,
    target_territory: campaign.targetTerritory,
    status: campaign.status,
    notes: campaign.notes.trim() || null,
  };
}

function validateCampaignRecord(campaign: CampaignInput): void {
  if (!campaign.name.trim()) throw new Error('Campaign name is required.');
  if (!campaign.clientId) throw new Error('Select a campaign client.');
  if (!isValidISODate(campaign.startDate) || !isValidISODate(campaign.endDate)) {
    throw new Error('Valid campaign start and end dates are required.');
  }
  if (campaign.endDate < campaign.startDate) {
    throw new Error('Campaign end date must be on or after its start date.');
  }
  if (
    campaign.intendedPlatforms.length === 0 ||
    campaign.intendedPlatforms.some((platform) => !RIGHTS_PLATFORMS.includes(platform))
  ) {
    throw new Error('Select valid intended platforms for the campaign.');
  }
  if (
    campaign.intendedUsageTypes.length === 0 ||
    campaign.intendedUsageTypes.some((usage) => !RIGHTS_USAGE_TYPES.includes(usage))
  ) {
    throw new Error('Select valid intended usage types for the campaign.');
  }
  if (!RIGHTS_TERRITORIES.includes(campaign.targetTerritory)) {
    throw new Error('Select a valid campaign territory.');
  }
  if (!CAMPAIGN_STATUSES.includes(campaign.status)) {
    throw new Error('Select a valid campaign status.');
  }
}

async function validateCampaignAssociations(
  campaign: CampaignInput,
  organizationId: string
): Promise<string[]> {
  const { data: client, error: clientError } = await supabase
    .from('clients')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('id', campaign.clientId)
    .maybeSingle();

  if (clientError) throw clientError;
  if (!client) throw new Error('Select a client from this organization.');

  const selectedAssetIds = [...new Set(campaign.selectedAssetIds)];
  if (selectedAssetIds.length !== campaign.selectedAssetIds.length) {
    throw new Error('A content asset may only be selected once per campaign.');
  }

  if (selectedAssetIds.length === 0) return selectedAssetIds;

  const { data: assets, error: assetsError } = await supabase
    .from('content_assets')
    .select('id, client_id')
    .eq('organization_id', organizationId)
    .in('id', selectedAssetIds);

  if (assetsError) throw assetsError;
  if ((assets ?? []).length !== selectedAssetIds.length) {
    throw new Error('Every selected content asset must belong to this organization.');
  }

  const incompatibleAsset = (assets ?? []).find(
    (asset) => asset.client_id && asset.client_id !== campaign.clientId
  );
  if (incompatibleAsset) {
    throw new Error('Selected assets must be unassigned or assigned to the campaign client.');
  }

  return selectedAssetIds;
}

async function getCampaignAssetIds(
  campaignId: string,
  organizationId: string
): Promise<string[]> {
  const { data, error } = await supabase
    .from('campaign_assets')
    .select('content_asset_id')
    .eq('organization_id', organizationId)
    .eq('campaign_id', campaignId);

  if (error) throw error;
  return (data ?? []).map((row) => row.content_asset_id);
}

async function insertCampaignAssetLinks(
  campaignId: string,
  organizationId: string,
  assetIds: string[]
): Promise<void> {
  if (assetIds.length === 0) return;

  const { error } = await supabase.from('campaign_assets').insert(
    assetIds.map((contentAssetId) => ({
      organization_id: organizationId,
      campaign_id: campaignId,
      content_asset_id: contentAssetId,
    }))
  );

  if (error) throw error;
}

async function replaceCampaignAssetIds(
  campaignId: string,
  organizationId: string,
  currentIds: string[],
  nextIds: string[]
): Promise<void> {
  const removedIds = currentIds.filter((id) => !nextIds.includes(id));
  const addedIds = nextIds.filter((id) => !currentIds.includes(id));
  let deletedIds: string[] = [];

  if (removedIds.length > 0) {
    const { data, error } = await supabase
      .from('campaign_assets')
      .delete()
      .eq('organization_id', organizationId)
      .eq('campaign_id', campaignId)
      .in('content_asset_id', removedIds)
      .select('content_asset_id');

    if (error) throw error;

    deletedIds = (data ?? []).map((row) => row.content_asset_id);
    if (deletedIds.length !== removedIds.length) {
      try {
        await insertCampaignAssetLinks(campaignId, organizationId, deletedIds);
      } catch (rollbackError) {
        throw new Error(
          `Some campaign asset links could not be removed. Restoring them also failed: ${errorMessage(rollbackError)}`
        );
      }
      throw new Error('One or more campaign asset links could not be removed.');
    }
  }

  try {
    await insertCampaignAssetLinks(campaignId, organizationId, addedIds);
  } catch (error) {
    try {
      await insertCampaignAssetLinks(campaignId, organizationId, deletedIds);
    } catch (rollbackError) {
      throw new Error(
        `${errorMessage(error)} Restoring previous campaign asset links also failed: ${errorMessage(rollbackError)}`
      );
    }
    throw error;
  }
}

export async function createCampaignRecord(input: CampaignInput): Promise<Campaign> {
  validateCampaignRecord(input);
  const { organizationId } = await getCurrentOrganization();
  const selectedAssetIds = await validateCampaignAssociations(input, organizationId);

  const { data, error } = await supabase
    .from('campaigns')
    .insert({
      organization_id: organizationId,
      ...campaignDatabasePayload(input),
    })
    .select('*')
    .single();

  if (error) throw error;

  try {
    await insertCampaignAssetLinks(data.id, organizationId, selectedAssetIds);
  } catch (linkError) {
    const { data: deletedCampaign, error: cleanupError } = await supabase
      .from('campaigns')
      .delete()
      .eq('id', data.id)
      .eq('organization_id', organizationId)
      .select('id')
      .maybeSingle();

    if (cleanupError || !deletedCampaign) {
      throw new Error(
        `Could not save campaign asset assignments: ${errorMessage(linkError)}. Removing the incomplete campaign also failed: ${errorMessage(cleanupError ?? 'No row was deleted')}`
      );
    }
    throw linkError;
  }

  return mapCampaignRow(data, selectedAssetIds);
}

export async function updateCampaignRecord(
  id: string,
  patch: Partial<Campaign>
): Promise<Campaign> {
  const { organizationId } = await getCurrentOrganization();
  const { data: currentRow, error: currentError } = await supabase
    .from('campaigns')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('id', id)
    .maybeSingle();

  if (currentError) throw currentError;
  if (!currentRow) {
    throw new Error('Campaign could not be found or you do not have permission to update it.');
  }

  const currentAssetIds = await getCampaignAssetIds(id, organizationId);
  const currentCampaign = mapCampaignRow(currentRow, currentAssetIds);
  const updatedCampaign: Campaign = { ...currentCampaign, ...patch };
  validateCampaignRecord(updatedCampaign);
  const nextAssetIds = await validateCampaignAssociations(updatedCampaign, organizationId);

  const { data, error } = await supabase
    .from('campaigns')
    .update(campaignDatabasePayload(updatedCampaign))
    .eq('organization_id', organizationId)
    .eq('id', id)
    .select('*')
    .maybeSingle();

  if (error) throw error;
  if (!data) {
    throw new Error('Campaign could not be updated or you do not have permission.');
  }

  try {
    await replaceCampaignAssetIds(id, organizationId, currentAssetIds, nextAssetIds);
  } catch (linkError) {
    const { error: rollbackError } = await supabase
      .from('campaigns')
      .update(campaignDatabasePayload(currentCampaign))
      .eq('organization_id', organizationId)
      .eq('id', id);

    if (rollbackError) {
      throw new Error(
        `${errorMessage(linkError)} Restoring the previous campaign details also failed: ${errorMessage(rollbackError)}`
      );
    }
    throw linkError;
  }

  return mapCampaignRow(data, nextAssetIds);
}

export async function deleteCampaignRecord(id: string): Promise<void> {
  const { organizationId } = await getCurrentOrganization();
  const { data: campaign, error: campaignError } = await supabase
    .from('campaigns')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('id', id)
    .maybeSingle();

  if (campaignError) throw campaignError;
  if (!campaign) {
    throw new Error('Campaign could not be found or you do not have permission to delete it.');
  }

  const [assignments, tasks, issues, impressionTargets, approvalRequests] = await Promise.all([
    supabase.from('campaign_creator_assignments').select('id').eq('organization_id', organizationId).eq('campaign_id', id).limit(1).maybeSingle(),
    supabase.from('campaign_tasks').select('id').eq('organization_id', organizationId).eq('campaign_id', id).limit(1).maybeSingle(),
    supabase.from('campaign_issues').select('id').eq('organization_id', organizationId).eq('campaign_id', id).limit(1).maybeSingle(),
    supabase.from('campaign_impression_targets').select('id').eq('organization_id', organizationId).eq('campaign_id', id).limit(1).maybeSingle(),
    supabase.from('client_campaign_approval_requests').select('id').eq('organization_id', organizationId).eq('campaign_id', id).limit(1).maybeSingle(),
  ]);
  for (const result of [assignments, tasks, issues, impressionTargets, approvalRequests]) {
    if (result.error) throw result.error;
  }
  if (assignments.data || tasks.data || issues.data || impressionTargets.data || approvalRequests.data) {
    throw new Error('This campaign has workflow history and cannot be deleted. Complete closeout and archive it instead.');
  }

  const assetIds = await getCampaignAssetIds(id, organizationId);
  if (assetIds.length > 0) {
    const { data: deletedLinks, error: linkError } = await supabase
      .from('campaign_assets')
      .delete()
      .eq('organization_id', organizationId)
      .eq('campaign_id', id)
      .select('content_asset_id');

    if (linkError) throw linkError;

    const deletedIds = (deletedLinks ?? []).map((row) => row.content_asset_id);
    if (deletedIds.length !== assetIds.length) {
      try {
        await insertCampaignAssetLinks(id, organizationId, deletedIds);
      } catch (rollbackError) {
        throw new Error(
          `Campaign asset links could not all be removed. Restoring them also failed: ${errorMessage(rollbackError)}`
        );
      }
      throw new Error('Campaign asset links could not all be removed.');
    }
  }

  const { data: deletedCampaign, error: deleteError } = await supabase
    .from('campaigns')
    .delete()
    .eq('organization_id', organizationId)
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (deleteError || !deletedCampaign) {
    if (assetIds.length > 0) {
      try {
        await insertCampaignAssetLinks(id, organizationId, assetIds);
      } catch (rollbackError) {
        throw new Error(
          `${errorMessage(deleteError ?? 'Campaign could not be deleted')}. Restoring its asset links also failed: ${errorMessage(rollbackError)}`
        );
      }
    }

    if (deleteError) throw deleteError;
    throw new Error(
      'Campaign could not be deleted. It may have dependent records or you may not have permission.'
    );
  }
}

type DocumentInput = Omit<DocumentRecord, 'id' | 'uploadedAt' | 'storagePath'>;

function mapDocumentRow(row: any): DocumentRecord {
  return {
    id: row.id,
    title: row.title,
    documentType: row.document_type ?? 'Creator Agreement',
    clientId: row.client_id ?? '',
    creatorId: row.creator_id ?? '',
    fileName: row.file_name ?? '',
    fileSizeLabel: row.file_size_label ?? '',
    uploadedAt: row.uploaded_at ?? today(),
    notes: row.notes ?? '',
    storagePath: row.storage_path ?? null,
  };
}

function documentMimeType(fileName: string): string | undefined {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? '';
  return DOCUMENT_MIME_TYPES[extension]?.[0];
}

function validateDocumentFile(file: File): { contentType: string; storageName: string } {
  if (file.size <= 0) throw new Error('Choose a non-empty document file.');
  if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
    throw new Error('Document files must be 25 MB or smaller.');
  }

  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const allowedTypes = DOCUMENT_MIME_TYPES[extension];
  if (!allowedTypes) {
    throw new Error('Choose a PDF, Word, OpenDocument, RTF, or plain-text file.');
  }

  const declaredType = file.type.toLowerCase();
  if (
    declaredType &&
    declaredType !== 'application/octet-stream' &&
    !allowedTypes.includes(declaredType)
  ) {
    throw new Error('The selected file type does not match its filename.');
  }

  const storageName = file.name
    .replace(/[\\/]/g, '_')
    .replace(/[^A-Za-z0-9._()-]/g, '_')
    .slice(0, 180);
  if (!storageName || storageName === '.' || storageName === '..') {
    throw new Error('The selected file has an invalid filename.');
  }

  return { contentType: allowedTypes[0], storageName };
}

function formatDocumentSize(size: number): string {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

async function deleteDocumentMetadataRecord(id: string): Promise<void> {
  const { error } = await supabase.rpc('delete_document_metadata', {
    p_document_id: id,
  });
  if (error) throw error;
}

async function cleanupPartialDocumentRecord(
  id: string,
  storagePath: string
): Promise<void> {
  let fileCleanupError: unknown;
  try {
    const { error } = await supabase.storage
      .from(DOCUMENTS_BUCKET)
      .remove([storagePath]);
    fileCleanupError = error;
  } catch (error) {
    fileCleanupError = error;
  }

  try {
    await deleteDocumentMetadataRecord(id);
  } catch (metadataCleanupError) {
    throw new Error(
      `Metadata cleanup could not be confirmed: ${errorMessage(metadataCleanupError)}${fileCleanupError ? ` File cleanup also failed: ${errorMessage(fileCleanupError)}` : ''}`
    );
  }
}

async function restoreDocumentFile(
  storagePath: string,
  file: Blob,
  fileName: string
): Promise<void> {
  const knownMimeTypes = Object.values(DOCUMENT_MIME_TYPES).flat();
  const contentType =
    (file.type && knownMimeTypes.includes(file.type) ? file.type : undefined) ??
    documentMimeType(fileName);
  if (!contentType) {
    throw new Error('The document file type could not be determined for restoration.');
  }

  let lastUploadError: unknown;
  let lastVerificationError: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { error: uploadError } = await supabase.storage
        .from(DOCUMENTS_BUCKET)
        .upload(storagePath, file, { contentType, upsert: false });
      if (!uploadError) return;
      lastUploadError = uploadError;
    } catch (uploadError) {
      lastUploadError = uploadError;
    }

    try {
      const { data: restoredFile, error: verificationError } = await supabase.storage
        .from(DOCUMENTS_BUCKET)
        .download(storagePath);
      if (!verificationError && restoredFile.size === file.size) return;
      lastVerificationError =
        verificationError ?? new Error('The restored file size does not match the original.');
    } catch (verificationError) {
      lastVerificationError = verificationError;
    }
  }

  throw new Error(
    `File restoration could not be confirmed after two attempts: ${errorMessage(lastUploadError ?? 'Upload did not complete')}. Verification failed: ${errorMessage(lastVerificationError ?? 'Verification did not complete')}`
  );
}

export async function createDocumentRecord(
  input: DocumentInput,
  file: File
): Promise<DocumentRecord> {
  if (!input.title.trim()) throw new Error('Document title is required.');
  const { contentType, storageName } = validateDocumentFile(file);
  const { organizationId } = await getCurrentOrganization();

  if (input.clientId) {
    const { data, error } = await supabase
      .from('clients')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('id', input.clientId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Select a client from this organization.');
  }

  if (input.creatorId) {
    const { data, error } = await supabase
      .from('creators')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('id', input.creatorId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Select a creator from this organization.');
  }

  const id = crypto.randomUUID();
  const storagePath = `${organizationId}/${id}/${storageName}`;
  const documentInput = {
    id,
    organization_id: organizationId,
    title: input.title.trim(),
    document_type: input.documentType,
    client_id: input.clientId || null,
    creator_id: input.creatorId || null,
    file_name: file.name,
    file_size_label: formatDocumentSize(file.size),
    storage_path: storagePath,
    notes: input.notes.trim() || null,
  };

  const { data, error } = await supabase
    .from('documents')
    .insert(documentInput)
    .select('*')
    .single();

  if (error || !data) {
    const { data: existing, error: lookupError } = await supabase
      .from('documents')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('id', id)
      .maybeSingle();

    if (lookupError) {
      try {
        await cleanupPartialDocumentRecord(id, storagePath);
      } catch (cleanupError) {
        throw new Error(
          `${errorMessage(error ?? 'Document metadata could not be saved')}. Checking for a partial record failed: ${errorMessage(lookupError)}. Cleanup could not be confirmed: ${errorMessage(cleanupError)}`
        );
      }

      throw new Error(
        `${errorMessage(error ?? 'Document metadata could not be saved')}. Checking for a partial record failed: ${errorMessage(lookupError)}. Partial metadata and file cleanup was confirmed by the deletion RPC.`
      );
    }

    if (existing) {
      try {
        await deleteDocumentMetadataRecord(id);
      } catch (cleanupError) {
        throw new Error(
          `${errorMessage(error ?? 'Document metadata could not be saved')}. Removing the partial document record also failed: ${errorMessage(cleanupError)}`
        );
      }
    }

    if (error) throw error;
    throw new Error('Document metadata could not be saved.');
  }

  const { error: uploadError } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .upload(storagePath, file, { contentType, upsert: false });

  if (uploadError) {
    const { error: removeError } = await supabase.storage
      .from(DOCUMENTS_BUCKET)
      .remove([storagePath]);

    try {
      await deleteDocumentMetadataRecord(id);
    } catch (cleanupError) {
      let restoreError: string | undefined;
      if (!removeError) {
        const { error: fileRestoreError } = await supabase.storage
          .from(DOCUMENTS_BUCKET)
          .upload(storagePath, file, { contentType, upsert: false });
        if (fileRestoreError) restoreError = errorMessage(fileRestoreError);
      }

      throw new Error(
        `File upload failed: ${errorMessage(uploadError)}. Removing the partial document record also failed: ${errorMessage(cleanupError)}${removeError ? ` File cleanup also failed: ${errorMessage(removeError)}` : ''}${restoreError ? ` Restoring the file also failed: ${restoreError}` : ''}`
      );
    }

    throw uploadError;
  }

  return mapDocumentRow(data);
}

export async function getDocumentSignedUrlRecord(
  id: string,
  download: boolean
): Promise<string> {
  const { organizationId } = await getCurrentOrganization();
  const { data: document, error: documentError } = await supabase
    .from('documents')
    .select('storage_path, file_name')
    .eq('organization_id', organizationId)
    .eq('id', id)
    .maybeSingle();

  if (documentError) throw documentError;
  if (!document) throw new Error('Document could not be found in this workspace.');
  if (!document.storage_path) throw new Error('This document has no uploaded file.');
  if (!document.storage_path.startsWith(`${organizationId}/${id}/`)) {
    throw new Error('The stored document path is invalid for this workspace.');
  }

  const { data, error } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .createSignedUrl(
      document.storage_path,
      DOCUMENT_URL_TTL_SECONDS,
      download ? { download: document.file_name ?? true } : undefined
    );

  if (error) throw error;
  return data.signedUrl;
}

export async function getDocumentAuditHistoryRecord(
  documentId: string
): Promise<DocumentAuditEntry[]> {
  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase
    .from('audit_logs')
    .select('id, action, entity_label, actor_id, created_at, details')
    .eq('organization_id', organizationId)
    .eq('entity_type', 'document')
    .eq('entity_id', documentId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data ?? []).map((row): DocumentAuditEntry => ({
    id: row.id,
    action: row.action as DocumentAuditEntry['action'],
    entityLabel: row.entity_label ?? 'Document',
    actorId: row.actor_id ?? null,
    createdAt: row.created_at,
    details: (row.details && typeof row.details === 'object' && !Array.isArray(row.details)
      ? row.details
      : {}) as Record<string, unknown>,
  }));
}

export async function deleteDocumentRecord(id: string): Promise<void> {
  const { organizationId } = await getCurrentOrganization();
  const { data: document, error: documentError } = await supabase
    .from('documents')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('id', id)
    .maybeSingle();

  if (documentError) throw documentError;
  if (!document) throw new Error('Document could not be found in this workspace.');

  const { data: linkedById, error: linkedByIdError } = await supabase
    .from('usage_rights')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('document_id', id)
    .limit(1)
    .maybeSingle();
  if (linkedByIdError) throw linkedByIdError;

  if (document.file_name) {
    const { data: linkedByName, error: linkedByNameError } = await supabase
      .from('usage_rights')
      .select('id')
      .eq('organization_id', organizationId)
      .eq('document_name', document.file_name)
      .limit(1)
      .maybeSingle();
    if (linkedByNameError) throw linkedByNameError;
    if (linkedByName) {
      throw new Error('This document is linked to usage rights. Unlink it before deleting.');
    }
  }
  if (linkedById) {
    throw new Error('This document is linked to usage rights. Unlink it before deleting.');
  }

  const { data: linkedContract, error: linkedContractError } = await supabase
    .from('creator_contracts')
    .select('id')
    .eq('organization_id', organizationId)
    .eq('document_id', id)
    .limit(1)
    .maybeSingle();
  if (linkedContractError) throw linkedContractError;
  if (linkedContract) {
    throw new Error('This document is attached to a creator contract and cannot be deleted. Unlink or replace the document first.');
  }

  let fileBackup: Blob | undefined;
  const storagePath = document.storage_path as string | null;
  if (storagePath) {
    if (!storagePath.startsWith(`${organizationId}/${id}/`)) {
      throw new Error('The stored document path is invalid for this workspace.');
    }

    const { data, error } = await supabase.storage
      .from(DOCUMENTS_BUCKET)
      .download(storagePath);
    if (error) throw error;
    fileBackup = data;

    const { error: removeError } = await supabase.storage
      .from(DOCUMENTS_BUCKET)
      .remove([storagePath]);
    if (removeError) throw removeError;
  }

  try {
    await deleteDocumentMetadataRecord(id);
  } catch (deleteError) {
    if (storagePath && fileBackup) {
      try {
        await restoreDocumentFile(storagePath, fileBackup, document.file_name ?? '');
      } catch (restoreError) {
        throw new Error(
          `Document metadata deletion failed: ${errorMessage(deleteError)}. File restoration also failed: ${errorMessage(restoreError)}. The document record may remain without an accessible file.`
        );
      }
    }
    throw deleteError;
  }
}

const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  'expired',
  'expiring_soon',
  'pending_approval',
];

export async function reconcileUsageRightNotificationsRecord(): Promise<
  WorkspaceNotification[]
> {
  const { organizationId, userId } = await getCurrentOrganization();
  const { error: reconcileError } = await supabase.rpc(
    'reconcile_usage_right_notifications',
    { p_organization_id: organizationId }
  );

  if (reconcileError) {
    if (reconcileError.code === 'PGRST202' || reconcileError.code === '42883') {
      throw new Error(
        'Persistent notifications are not enabled in Supabase yet. Apply the notifications migration, then retry.'
      );
    }
    throw reconcileError;
  }

  const { data, error } = await supabase
    .from('notifications')
    .select('id, category, title, message, is_read, read_at')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .like('event_key', 'usage-right:%')
    .in('category', NOTIFICATION_CATEGORIES)
    .is('resolved_at', null)
    .order('last_occurrence_at', { ascending: false });

  if (error) throw error;

  return (data ?? []).map((row): WorkspaceNotification => {
    const category = row.category as NotificationCategory;
    return {
      id: row.id,
      category,
      title: row.title,
      description: row.message ?? '',
      targetPage: category === 'pending_approval' ? 'rights' : 'expiring',
      isRead: row.is_read || row.read_at !== null,
    };
  });
}

export async function markUsageRightNotificationReadRecord(
  notificationId: string
): Promise<void> {
  const { organizationId, userId } = await getCurrentOrganization();
  const timestamp = new Date().toISOString();
  const { data, error } = await supabase
    .from('notifications')
    .update({ is_read: true, read_at: timestamp, updated_at: timestamp })
    .eq('id', notificationId)
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .is('resolved_at', null)
    .select('id')
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('Notification could not be found or marked as read.');
}

export async function markAllUsageRightNotificationsReadRecord(): Promise<void> {
  const { organizationId, userId } = await getCurrentOrganization();
  const timestamp = new Date().toISOString();
  const { error } = await supabase
    .from('notifications')
    .update({ is_read: true, read_at: timestamp, updated_at: timestamp })
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .like('event_key', 'usage-right:%')
    .is('resolved_at', null)
    .eq('is_read', false);

  if (error) throw error;
}
