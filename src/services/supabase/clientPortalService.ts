import { supabase } from '../../lib/supabaseClient';
import { ClientPortalInvite, ClientPortalRole } from '../../types/domain';
import { getCurrentOrganization } from './workspaceService';

export async function loadClientPortalInvites(clientId: string): Promise<ClientPortalInvite[]> {
  const { organizationId } = await getCurrentOrganization();
  const { data, error } = await supabase.from('client_portal_invites').select('*')
    .eq('organization_id', organizationId).eq('client_id', clientId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((row: any) => ({
    id: row.id,
    clientId: row.client_id,
    email: row.email,
    role: row.role,
    status: row.status === 'Invited' && new Date(row.expires_at).getTime() <= Date.now() ? 'Expired' : row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
  }));
}

export async function sendClientPortalInvite(clientId: string, role: ClientPortalRole, email: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('client-draft-review', {
    body: { action: 'send_portal_invite', clientId, role, email },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Could not send the client portal invitation.');
}

export async function revokeClientPortalInvite(inviteId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('client-draft-review', {
    body: { action: 'revoke_portal', inviteId },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Could not revoke client portal access.');
}
