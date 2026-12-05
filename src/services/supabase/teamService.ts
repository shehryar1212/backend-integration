import { supabase } from '../../lib/supabaseClient';
import {
  OrganizationInvite,
  WorkspaceMember,
  WorkspaceRole,
} from '../../types/domain';

export const ACTIVE_ORG_STORAGE_KEY = 'crm_active_org_id';

export const WORKSPACE_ROLE_META: Record<
  WorkspaceRole,
  {
    label: string;
    shortLabel: string;
    description: string;
    badgeClass: string;
  }
> = {
  owner_admin: {
    label: 'Owner / Admin',
    shortLabel: 'Owner / Admin',
    description: 'Full access to workspace records, billing-level settings, team invites, and seat roles.',
    badgeClass: 'bg-[#edf3ff] text-blue-800 border border-blue-200',
  },
  account_manager: {
    label: 'Account Manager',
    shortLabel: 'Account Manager',
    description: 'Manage clients, creators, assets, usage rights, Spark Codes, campaigns, and documents.',
    badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
  },
  media_buyer: {
    label: 'Read-Only Media Buyer',
    shortLabel: 'Media Buyer (Read-Only)',
    description: 'Inspect rights & campaign clearance, copy Spark Codes & ad briefs, and export reports.',
    badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
  },
};

export function normalizeWorkspaceRole(value: unknown): WorkspaceRole {
  if (value === 'owner_admin' || value === 'account_manager' || value === 'media_buyer') {
    return value;
  }
  return 'owner_admin';
}

export function setActiveOrganizationId(organizationId: string | null): void {
  try {
    if (organizationId) {
      window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, organizationId);
    } else {
      window.localStorage.removeItem(ACTIVE_ORG_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode issues
  }
}

export function getActiveOrganizationId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function isMissingTeamFeatureError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    error.code === '42P01' ||
    error.code === '42703' ||
    /does not exist|schema cache/i.test(error.message ?? '')
  );
}

export interface CreateInviteResult {
  inviteId: string;
  token: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
  inviteUrl: string;
  emailSent: boolean;
  deliveryNotice: string;
}

export interface PublicOrganizationInvite {
  organization_name: string;
  email: string;
  role: WorkspaceRole;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expires_at: string;
  accepted_at?: string | null;
}

export interface AcceptOrganizationInviteResult {
  organization_id: string;
  organization_name: string;
  role: WorkspaceRole;
}

export async function listWorkspaceMembersRecord(
  organizationId: string
): Promise<{ members: WorkspaceMember[]; schemaReady: boolean }> {
  const { data, error } = await supabase.rpc('get_workspace_members', {
    p_organization_id: organizationId,
  });

  if (error) {
    if (isMissingTeamFeatureError(error)) {
      return { members: [], schemaReady: false };
    }
    throw error;
  }

  const members: WorkspaceMember[] = (Array.isArray(data) ? data : []).map((row: any) => ({
    userId: row.user_id,
    email: row.email ?? '',
    fullName: row.full_name ?? 'Workspace Member',
    role: normalizeWorkspaceRole(row.role),
    joinedAt: row.joined_at ?? new Date().toISOString(),
    isCurrentUser: Boolean(row.is_current_user),
  }));

  return { members, schemaReady: true };
}

export async function listOrganizationInvitesRecord(
  organizationId: string
): Promise<OrganizationInvite[]> {
  const { data, error } = await supabase
    .from('organization_invites')
    .select('id, email, role, status, created_at, expires_at, accepted_at')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    if (isMissingTeamFeatureError(error)) {
      return [];
    }
    throw error;
  }

  return (data ?? []).map((row: any): OrganizationInvite => ({
    id: row.id,
    email: row.email,
    role: normalizeWorkspaceRole(row.role),
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at ?? null,
  }));
}

export async function createOrganizationInviteRecord(
  organizationId: string,
  email: string,
  role: WorkspaceRole,
  expiresInDays = 7
): Promise<CreateInviteResult> {
  const { data, error } = await supabase.rpc('create_organization_invite', {
    p_organization_id: organizationId,
    p_email: email.trim().toLowerCase(),
    p_role: role,
    p_expires_in_days: expiresInDays,
  });

  if (error) {
    if (isMissingTeamFeatureError(error)) {
      throw new Error(
        'Team invitations require the latest database migration. Apply the team management migration in Supabase, then try again.'
      );
    }
    throw error;
  }

  if (!data?.invite_id || !data?.token) {
    throw new Error('The invitation was created, but its secure link was not returned.');
  }

  const inviteUrl = `${window.location.origin}/team-invite?token=${encodeURIComponent(data.token)}`;
  let emailSent = false;
  let deliveryNotice = '';

  const { error: emailError } = await supabase.functions.invoke('send-team-invite', {
    body: { inviteId: data.invite_id, token: data.token },
  });

  if (emailError) {
    deliveryNotice = `Invite link created, but the email could not be sent (${emailError.message}). Copy and share the invite link below.`;
  } else {
    emailSent = true;
    deliveryNotice = `Invitation email sent to ${data.email}.`;
  }

  return {
    inviteId: data.invite_id,
    token: data.token,
    email: data.email,
    role: normalizeWorkspaceRole(data.role),
    expiresAt: data.expires_at,
    inviteUrl,
    emailSent,
    deliveryNotice,
  };
}

export async function revokeOrganizationInviteRecord(inviteId: string): Promise<void> {
  const { error } = await supabase.rpc('revoke_organization_invite', {
    p_invite_id: inviteId,
  });
  if (error) throw error;
}

export async function updateMemberRoleRecord(
  organizationId: string,
  userId: string,
  role: WorkspaceRole
): Promise<void> {
  const { error } = await supabase.rpc('update_organization_member_role', {
    p_organization_id: organizationId,
    p_user_id: userId,
    p_role: role,
  });
  if (error) throw error;
}

export async function removeMemberSeatRecord(
  organizationId: string,
  userId: string
): Promise<void> {
  const { error } = await supabase.rpc('remove_organization_member', {
    p_organization_id: organizationId,
    p_user_id: userId,
  });
  if (error) throw error;
}

export async function getOrganizationInviteByToken(
  token: string
): Promise<PublicOrganizationInvite | null> {
  const { data, error } = await supabase.rpc('get_organization_invite', {
    p_token: token,
  });

  if (error) throw error;
  if (!data) return null;

  return {
    organization_name: data.organization_name ?? 'Agency Workspace',
    email: data.email ?? '',
    role: normalizeWorkspaceRole(data.role),
    status: data.status,
    expires_at: data.expires_at,
    accepted_at: data.accepted_at ?? null,
  };
}

export async function acceptOrganizationInviteByToken(
  token: string
): Promise<AcceptOrganizationInviteResult> {
  const { data, error } = await supabase.rpc('accept_organization_invite', {
    p_token: token,
  });

  if (error) throw error;
  if (!data?.organization_id) {
    throw new Error('Could not complete workspace invitation.');
  }

  setActiveOrganizationId(data.organization_id);

  return {
    organization_id: data.organization_id,
    organization_name: data.organization_name ?? 'Agency Workspace',
    role: normalizeWorkspaceRole(data.role),
  };
}
