import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const headers = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function response(status: number, body: Record<string, unknown>, origin: string | null, appUrl: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Access-Control-Allow-Origin': origin === appUrl ? appUrl : appUrl },
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c] ?? c);
}

function makeToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(48));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (request) => {
  const appUrl = Deno.env.get('APP_BASE_URL')?.replace(/\/$/, '') ?? '';
  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: { ...headers, 'Access-Control-Allow-Origin': appUrl } });
  }
  if (request.method !== 'POST') return response(405, { error: 'Method not allowed.' }, origin, appUrl);
  if (!appUrl || (origin && origin !== appUrl)) return response(403, { error: 'This app origin is not allowed.' }, origin, appUrl);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return response(500, { error: 'Client review service is not configured.' }, origin, appUrl);
  }

  let body: { action?: string; token?: string; deliverableId?: string; draftVersionId?: string; decision?: string; note?: string; clientId?: string; role?: 'Reviewer' | 'Viewer'; inviteId?: string; email?: string; campaignId?: string };
  try { body = await request.json(); } catch { return response(400, { error: 'Invalid request body.' }, origin, appUrl); }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });



  if (body.action === 'send_campaign_approval') {
    const authorization = request.headers.get('authorization');
    if (!authorization || !body.campaignId) return response(401, { error: 'Sign in and select a campaign.' }, origin, appUrl);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return response(401, { error: 'Your session is invalid.' }, origin, appUrl);
    const { data: campaign, error: campaignError } = await userClient.from('campaigns')
      .select('id,organization_id,client_id,name,status,start_date,end_date,intended_platforms,intended_usage_types,target_territory')
      .eq('id', body.campaignId).single();
    if (campaignError || !campaign) return response(404, { error: 'Campaign not found.' }, origin, appUrl);
    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: campaign.organization_id });
    if (writable !== true) return response(403, { error: 'You do not have permission to request client approval.' }, origin, appUrl);
    if (campaign.status !== 'Awaiting Approval') return response(409, { error: 'The campaign must be submitted for approval before sending it to the client.' }, origin, appUrl);
    const { data: client } = await userClient.from('clients').select('brand_name,contact_name,contact_email')
      .eq('organization_id', campaign.organization_id).eq('id', campaign.client_id).single();
    if (!client?.contact_email) return response(400, { error: 'Add a client contact email before requesting campaign approval.' }, origin, appUrl);
    await admin.from('client_campaign_approval_requests').update({ status: 'expired' })
      .eq('organization_id', campaign.organization_id).eq('campaign_id', campaign.id)
      .eq('status', 'pending').lte('expires_at', new Date().toISOString());
    const { data: existing } = await admin.from('client_campaign_approval_requests').select('id')
      .eq('organization_id', campaign.organization_id).eq('campaign_id', campaign.id)
      .eq('status', 'pending').gt('expires_at', new Date().toISOString()).maybeSingle();
    if (existing) return response(409, { error: 'A client approval request is already pending for this campaign.' }, origin, appUrl);

    const token = makeToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: approvalRequest, error: insertError } = await admin.from('client_campaign_approval_requests').insert({
      organization_id: campaign.organization_id,
      campaign_id: campaign.id,
      client_id: campaign.client_id,
      token_hash: await sha256Hex(token),
      requested_by: userData.user.id,
      expires_at: expiresAt,
    }).select('id').single();
    if (insertError || !approvalRequest) return response(500, { error: 'Could not create the client campaign approval request.' }, origin, appUrl);

    const mailKey = Deno.env.get('BREVO_API_KEY');
    const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
    const senderName = Deno.env.get('BREVO_SENDER_NAME') || 'Creator Rights Manager';
    if (!mailKey || !senderEmail) {
      await admin.from('client_campaign_approval_requests').update({ status: 'revoked' }).eq('id', approvalRequest.id);
      return response(500, { error: 'Email delivery is not configured.' }, origin, appUrl);
    }
    const link = `${appUrl}/client-campaign-approval?token=${encodeURIComponent(token)}`;
    const html = `
      <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;line-height:1.5">
        <h2 style="font-size:22px">Campaign approval requested</h2>
        <p>Hello ${escapeHtml(client.contact_name || 'there')},</p>
        <p>Please review the campaign plan for <strong>${escapeHtml(campaign.name)}</strong>.</p>
        <p>Campaign period: ${escapeHtml(campaign.start_date)} to ${escapeHtml(campaign.end_date)}</p>
        <p>Platforms: ${escapeHtml((campaign.intended_platforms ?? []).join(', '))}</p>
        <p>Usage: ${escapeHtml((campaign.intended_usage_types ?? []).join(', '))}</p>
        <p>Territory: ${escapeHtml(campaign.target_territory ?? 'Not specified')}</p>
        <p><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Review campaign</a></p>
        <p style="font-size:12px;color:#64748b">This secure approval link expires in seven days.</p>
      </div>`;
    const mail = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { accept: 'application/json', 'api-key': mailKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: client.contact_email, name: client.contact_name || client.brand_name }],
        subject: `Campaign approval requested: ${campaign.name}`,
        htmlContent: html,
      }),
    });
    if (!mail.ok) {
      const detail = await mail.text();
      console.error('Client campaign approval email failed:', mail.status, detail.slice(0, 500));
      await admin.from('client_campaign_approval_requests').update({ status: 'revoked' }).eq('id', approvalRequest.id);
      return response(502, { error: 'The campaign approval email could not be sent.' }, origin, appUrl);
    }
    return response(200, { sent: true, expiresAt }, origin, appUrl);
  }

  if (body.action === 'get_campaign_approval' || body.action === 'respond_campaign_approval') {
    if (!body.token || body.token.length < 64 || body.token.length > 128) return response(400, { error: 'Invalid campaign approval token.' }, origin, appUrl);
    const campaignTokenHash = await sha256Hex(body.token);
    const { data: approvalRequest } = await admin.from('client_campaign_approval_requests')
      .select('id,organization_id,campaign_id,client_id,status,expires_at,response_note')
      .eq('token_hash', campaignTokenHash).maybeSingle();
    if (!approvalRequest) return response(404, { error: 'This campaign approval link is invalid or unavailable.' }, origin, appUrl);
    if (approvalRequest.status === 'pending' && new Date(approvalRequest.expires_at).getTime() <= Date.now()) {
      await admin.from('client_campaign_approval_requests').update({ status: 'expired' }).eq('id', approvalRequest.id);
      approvalRequest.status = 'expired';
    }
    if (['expired','revoked'].includes(approvalRequest.status) && body.action === 'get_campaign_approval') {
      return response(200, { request: {
        status: approvalRequest.status,
        expiresAt: approvalRequest.expires_at,
        responseNote: null,
      } }, origin, appUrl);
    }
    if (body.action === 'respond_campaign_approval') {
      if (!['approved','changes_requested','rejected'].includes(body.decision ?? '')) return response(400, { error: 'Choose approve, request changes, or reject.' }, origin, appUrl);
      if ((body.note ?? '').length > 2000) return response(400, { error: 'The note must be 2,000 characters or fewer.' }, origin, appUrl);
      const { data, error } = await admin.rpc('respond_to_client_campaign_approval_request', {
        p_token_hash: campaignTokenHash,
        p_decision: body.decision,
        p_note: body.note?.trim() || null,
      });
      if (error) return response(409, { error: error.message }, origin, appUrl);
      return response(200, { result: data }, origin, appUrl);
    }
    const [{ data: campaign }, { data: client }] = await Promise.all([
      admin.from('campaigns').select('name,status,start_date,end_date,intended_platforms,intended_usage_types,target_territory')
        .eq('organization_id', approvalRequest.organization_id).eq('id', approvalRequest.campaign_id).single(),
      admin.from('clients').select('brand_name,contact_name')
        .eq('organization_id', approvalRequest.organization_id).eq('id', approvalRequest.client_id).single(),
    ]);
    if (!campaign || !client) return response(404, { error: 'Campaign details are unavailable.' }, origin, appUrl);
    return response(200, { request: {
      status: approvalRequest.status,
      expiresAt: approvalRequest.expires_at,
      responseNote: approvalRequest.response_note,
      campaignName: campaign.name,
      campaignStatus: campaign.status,
      startDate: campaign.start_date,
      endDate: campaign.end_date,
      platforms: campaign.intended_platforms ?? [],
      usageTypes: campaign.intended_usage_types ?? [],
      territory: campaign.target_territory ?? '',
      clientName: client.brand_name,
      contactName: client.contact_name,
    } }, origin, appUrl);
  }

  if (body.action === 'send_portal_invite') {
    const authorization = request.headers.get('authorization');
    if (!authorization || !body.clientId || !['Reviewer','Viewer'].includes(body.role ?? '')) {
      return response(400, { error: 'Sign in and choose a client and access role.' }, origin, appUrl);
    }
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return response(401, { error: 'Your session is invalid.' }, origin, appUrl);
    const { data: client, error: clientError } = await userClient.from('clients')
      .select('id,organization_id,brand_name,contact_name,contact_email')
      .eq('id', body.clientId).single();
    if (clientError || !client) return response(404, { error: 'Client not found.' }, origin, appUrl);
    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: client.organization_id });
    if (writable !== true) return response(403, { error: 'You do not have permission to invite client portal users.' }, origin, appUrl);
    const email = String(body.email ?? client.contact_email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response(400, { error: 'Enter a valid client contact email before sending a portal invitation.' }, origin, appUrl);
    await admin.from('client_portal_invites').update({ status: 'Expired' })
      .eq('organization_id', client.organization_id).eq('client_id', client.id)
      .eq('status', 'Invited').lte('expires_at', new Date().toISOString());
    const { data: existing } = await admin.from('client_portal_invites').select('id')
      .eq('organization_id', client.organization_id).eq('client_id', client.id).eq('email', email)
      .in('status', ['Invited','Active']).maybeSingle();
    if (existing) return response(409, { error: 'This client contact already has an active portal invitation.' }, origin, appUrl);

    const token = makeToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: invite, error: inviteError } = await admin.from('client_portal_invites').insert({
      organization_id: client.organization_id,
      client_id: client.id,
      email,
      role: body.role,
      token_hash: await sha256Hex(token),
      invited_by: userData.user.id,
      expires_at: expiresAt,
    }).select('id').single();
    if (inviteError || !invite) return response(500, { error: 'Could not create the client portal invitation.' }, origin, appUrl);

    const mailKey = Deno.env.get('BREVO_API_KEY');
    const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
    const senderName = Deno.env.get('BREVO_SENDER_NAME') || 'Creator Rights Manager';
    if (!mailKey || !senderEmail) {
      await admin.from('client_portal_invites').update({ status: 'Revoked', revoked_at: new Date().toISOString() }).eq('id', invite.id);
      return response(500, { error: 'Email delivery is not configured.' }, origin, appUrl);
    }
    const link = `${appUrl}/client-portal?token=${encodeURIComponent(token)}`;
    const html = `
      <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;line-height:1.5">
        <h2 style="font-size:22px">Client portal invitation</h2>
        <p>Hello ${escapeHtml(client.contact_name || 'there')},</p>
        <p>${escapeHtml(client.brand_name)} has invited you to its Creator Rights Manager client portal.</p>
        <p>Your access role is <strong>${escapeHtml(body.role)}</strong>.</p>
        <p><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Open client portal</a></p>
        <p style="font-size:12px;color:#64748b">Accept this invitation within seven days. Access can be revoked by the agency.</p>
      </div>`;
    const mail = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { accept: 'application/json', 'api-key': mailKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email, name: client.contact_name || client.brand_name }],
        subject: `Client portal access: ${client.brand_name}`,
        htmlContent: html,
      }),
    });
    if (!mail.ok) {
      const detail = await mail.text();
      console.error('Client portal invitation email failed:', mail.status, detail.slice(0, 500));
      await admin.from('client_portal_invites').update({ status: 'Revoked', revoked_at: new Date().toISOString() }).eq('id', invite.id);
      return response(502, { error: 'The client portal invitation email could not be sent.' }, origin, appUrl);
    }
    return response(200, { sent: true, expiresAt }, origin, appUrl);
  }

  if (body.action === 'get_portal' || body.action === 'accept_portal' || body.action === 'review_via_portal') {
    if (!body.token || body.token.length < 64 || body.token.length > 128) return response(400, { error: 'Invalid client portal token.' }, origin, appUrl);
    const portalTokenHash = await sha256Hex(body.token);
    const { data: invite } = await admin.from('client_portal_invites')
      .select('id,organization_id,client_id,email,role,status,expires_at,accepted_at')
      .eq('token_hash', portalTokenHash).maybeSingle();
    if (!invite) return response(404, { error: 'This client portal link is invalid or unavailable.' }, origin, appUrl);

    if (invite.status === 'Invited' && new Date(invite.expires_at).getTime() <= Date.now()) {
      await admin.from('client_portal_invites').update({ status: 'Expired' }).eq('id', invite.id);
      invite.status = 'Expired';
    }

    if (body.action === 'accept_portal') {
      if (invite.status !== 'Invited') return response(409, { error: 'This client portal invitation is no longer available.' }, origin, appUrl);
      const acceptedAt = new Date().toISOString();
      const { data: activatedInvite, error } = await admin.from('client_portal_invites')
        .update({ status: 'Active', accepted_at: acceptedAt })
        .eq('id', invite.id).eq('status', 'Invited')
        .select('id').maybeSingle();
      if (error || !activatedInvite) {
        return response(409, { error: 'This invitation has already been used, expired, or revoked. Refresh the page or contact the agency.' }, origin, appUrl);
      }
      invite.status = 'Active';
      invite.accepted_at = acceptedAt;
    }

    if (invite.status !== 'Active') {
      return response(200, { portal: { status: invite.status, role: invite.role, email: invite.email } }, origin, appUrl);
    }

    if (body.action === 'review_via_portal') {
      if (invite.role !== 'Reviewer') return response(403, { error: 'Viewer access cannot approve or reject drafts.' }, origin, appUrl);
      if (!body.draftVersionId || !['approved','changes_requested','rejected'].includes(body.decision ?? '')) {
        return response(400, { error: 'A draft version and decision are required.' }, origin, appUrl);
      }
      if ((body.note ?? '').length > 2000) {
        return response(400, { error: 'The note must be 2,000 characters or fewer.' }, origin, appUrl);
      }
      const { data: pendingRequest } = await admin.from('client_draft_review_requests')
        .select('token_hash').eq('organization_id', invite.organization_id).eq('client_id', invite.client_id)
        .eq('draft_version_id', body.draftVersionId).eq('status', 'pending')
        .gt('expires_at', new Date().toISOString()).maybeSingle();
      if (!pendingRequest) return response(409, { error: 'This draft is not currently awaiting your review.' }, origin, appUrl);
      const { data, error } = await admin.rpc('respond_to_client_draft_review_request', {
        p_token_hash: pendingRequest.token_hash,
        p_decision: body.decision,
        p_note: body.note?.trim() || null,
      });
      if (error) return response(409, { error: error.message }, origin, appUrl);
      return response(200, { result: data }, origin, appUrl);
    }

    const [{ data: client }, { data: reviewRequests }] = await Promise.all([
      admin.from('clients').select('brand_name,contact_name').eq('organization_id', invite.organization_id).eq('id', invite.client_id).single(),
      admin.from('client_draft_review_requests').select('id,draft_version_id,expires_at')
        .eq('organization_id', invite.organization_id).eq('client_id', invite.client_id)
        .eq('status', 'pending').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }),
    ]);
    const pendingDrafts = [];
    for (const item of reviewRequests ?? []) {
      const [{ data: draft }, { data: deliverable }] = await Promise.all([
        admin.from('creator_draft_versions').select('id,deliverable_id,version_number,draft_url,creator_note')
          .eq('organization_id', invite.organization_id).eq('id', item.draft_version_id).single(),
        admin.from('creator_draft_versions').select('deliverable_id')
          .eq('organization_id', invite.organization_id).eq('id', item.draft_version_id).single(),
      ]);
      if (!draft || !deliverable) continue;
      const { data: itemDeliverable } = await admin.from('creator_deliverables').select('title,assignment_id')
        .eq('organization_id', invite.organization_id).eq('id', deliverable.deliverable_id).single();
      const { data: assignment } = await admin.from('campaign_creator_assignments').select('campaign_id,creator_id')
        .eq('organization_id', invite.organization_id).eq('id', itemDeliverable?.assignment_id).single();
      const [{ data: campaign }, { data: creator }] = await Promise.all([
        admin.from('campaigns').select('name').eq('organization_id', invite.organization_id).eq('id', assignment?.campaign_id).single(),
        admin.from('creators').select('full_name').eq('organization_id', invite.organization_id).eq('id', assignment?.creator_id).single(),
      ]);
      pendingDrafts.push({
        draftVersionId: draft.id,
        versionNumber: draft.version_number,
        draftUrl: draft.draft_url,
        creatorNote: draft.creator_note,
        deliverableTitle: itemDeliverable?.title ?? 'Deliverable',
        campaignName: campaign?.name ?? 'Campaign',
        creatorName: creator?.full_name ?? 'Creator',
        expiresAt: item.expires_at,
      });
    }
    return response(200, {
      portal: {
        status: invite.status,
        role: invite.role,
        email: invite.email,
        clientName: client?.brand_name ?? 'Client',
        contactName: client?.contact_name ?? null,
        pendingDrafts,
      },
    }, origin, appUrl);
  }

  if (body.action === 'revoke_portal') {
    const authorization = request.headers.get('authorization');
    if (!authorization || !body.inviteId) return response(401, { error: 'Sign in to revoke client portal access.' }, origin, appUrl);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return response(401, { error: 'Your session is invalid.' }, origin, appUrl);
    const { data: invite } = await userClient.from('client_portal_invites').select('id,organization_id')
      .eq('id', body.inviteId).maybeSingle();
    if (!invite) return response(404, { error: 'Client portal invitation not found.' }, origin, appUrl);
    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: invite.organization_id });
    if (writable !== true) return response(403, { error: 'You do not have permission to revoke client portal access.' }, origin, appUrl);
    const { error } = await admin.from('client_portal_invites')
      .update({ status: 'Revoked', revoked_at: new Date().toISOString() })
      .eq('id', invite.id).in('status', ['Invited','Active']);
    if (error) return response(409, { error: 'Could not revoke client portal access.' }, origin, appUrl);
    return response(200, { revoked: true }, origin, appUrl);
  }

  if (body.action === 'send') {
    const authorization = request.headers.get('authorization');
    if (!authorization) return response(401, { error: 'Sign in to send a client review request.' }, origin, appUrl);
    if (!body.deliverableId || !body.draftVersionId) return response(400, { error: 'Deliverable and draft version are required.' }, origin, appUrl);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return response(401, { error: 'Your session is invalid.' }, origin, appUrl);

    const { data: deliverable, error: deliverableError } = await userClient
      .from('creator_deliverables').select('id,title,status,assignment_id,organization_id')
      .eq('id', body.deliverableId).maybeSingle();
    if (deliverableError || !deliverable) return response(404, { error: 'Deliverable not found in your workspace.' }, origin, appUrl);

    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: deliverable.organization_id });
    if (writable !== true) return response(403, { error: 'You do not have permission to send client review requests.' }, origin, appUrl);
    if (deliverable.status !== 'Awaiting Client Review') return response(409, { error: 'Agency approval is required before sending a draft to the client.' }, origin, appUrl);

    const { data: assignment, error: assignmentError } = await userClient
      .from('campaign_creator_assignments').select('campaign_id,creator_id')
      .eq('organization_id', deliverable.organization_id).eq('id', deliverable.assignment_id).single();
    if (assignmentError) return response(400, { error: 'Creator assignment could not be loaded.' }, origin, appUrl);

    const [{ data: campaign }, { data: creator }, { data: draft }, { data: agencyReview }] = await Promise.all([
      userClient.from('campaigns').select('name,client_id').eq('organization_id', deliverable.organization_id).eq('id', assignment.campaign_id).single(),
      userClient.from('creators').select('full_name,email').eq('organization_id', deliverable.organization_id).eq('id', assignment.creator_id).single(),
      userClient.from('creator_draft_versions').select('id,version_number,draft_url,creator_note')
        .eq('organization_id', deliverable.organization_id).eq('id', body.draftVersionId).eq('deliverable_id', deliverable.id).single(),
      userClient.from('draft_review_decisions').select('id')
        .eq('organization_id', deliverable.organization_id).eq('draft_version_id', body.draftVersionId)
        .eq('review_stage', 'Agency').eq('decision', 'Approved for Client Review').maybeSingle(),
    ]);
    if (!campaign || !creator || !draft || !agencyReview) return response(409, { error: 'The selected draft version has not been approved by the agency.' }, origin, appUrl);

    const { data: latest } = await userClient.from('creator_draft_versions').select('id')
      .eq('organization_id', deliverable.organization_id).eq('deliverable_id', deliverable.id)
      .order('version_number', { ascending: false }).limit(1).maybeSingle();
    if (latest?.id !== draft.id) return response(409, { error: 'Only the latest draft version can be sent for client review.' }, origin, appUrl);

    const { data: client, error: clientError } = await userClient.from('clients')
      .select('brand_name,contact_name,contact_email').eq('organization_id', deliverable.organization_id)
      .eq('id', campaign.client_id).single();
    if (clientError || !client?.contact_email) return response(400, { error: 'Add a client contact email before requesting approval.' }, origin, appUrl);

    await admin.from('client_draft_review_requests').update({ status: 'expired' })
      .eq('organization_id', deliverable.organization_id).eq('draft_version_id', draft.id)
      .eq('status', 'pending').lte('expires_at', new Date().toISOString());
    const { data: existingRequest } = await admin.from('client_draft_review_requests')
      .select('id').eq('organization_id', deliverable.organization_id)
      .eq('draft_version_id', draft.id).eq('status', 'pending').gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (existingRequest) return response(409, { error: 'A client review email is already pending for this draft version.' }, origin, appUrl);

    const token = makeToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: reviewRequest, error: insertError } = await admin.from('client_draft_review_requests')
      .insert({
        organization_id: deliverable.organization_id,
        draft_version_id: draft.id,
        client_id: campaign.client_id,
        token_hash: await sha256Hex(token),
        sent_by: userData.user.id,
        expires_at: expiresAt,
      }).select('id').single();
    if (insertError || !reviewRequest) return response(500, { error: 'Could not create the client review request.' }, origin, appUrl);

    const mailKey = Deno.env.get('BREVO_API_KEY');
    const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
    const senderName = Deno.env.get('BREVO_SENDER_NAME') || 'Creator Rights Manager';
    if (!mailKey || !senderEmail) {
      await admin.from('client_draft_review_requests').update({ status: 'revoked' }).eq('id', reviewRequest.id);
      return response(500, { error: 'Email delivery is not configured.' }, origin, appUrl);
    }

    const link = `${appUrl}/client-draft-review?token=${encodeURIComponent(token)}`;
    const htmlContent = `
      <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;line-height:1.5">
        <h2 style="font-size:22px">Content draft ready for review</h2>
        <p>Hello ${escapeHtml(client.contact_name || 'there')},</p>
        <p>${escapeHtml(creator.full_name)} has a draft for ${escapeHtml(campaign.name)} ready for your review.</p>
        <p><strong>${escapeHtml(deliverable.title)}</strong> · Draft version ${draft.version_number}</p>
        <p><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Review draft</a></p>
        <p style="font-size:12px;color:#64748b">This secure review link expires in seven days. Your decision applies only to this draft version.</p>
      </div>`;
    const mail = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { accept: 'application/json', 'api-key': mailKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: client.contact_email, name: client.contact_name || client.brand_name }],
        subject: `Draft review requested: ${campaign.name}`,
        htmlContent,
      }),
    });
    if (!mail.ok) {
      const detail = await mail.text();
      console.error('Client draft review email failed:', mail.status, detail.slice(0, 500));
      await admin.from('client_draft_review_requests').update({ status: 'revoked' }).eq('id', reviewRequest.id);
      return response(502, { error: 'The review email could not be sent. Try again or contact support.' }, origin, appUrl);
    }
    return response(200, { sent: true, expiresAt }, origin, appUrl);
  }

  if (body.action === 'get') {
    if (!body.token || body.token.length < 64 || body.token.length > 128) return response(400, { error: 'Invalid review token.' }, origin, appUrl);
    const tokenHash = await sha256Hex(body.token);
    const { data: reviewRequest } = await admin.from('client_draft_review_requests')
      .select('id,organization_id,draft_version_id,client_id,status,expires_at,response_note')
      .eq('token_hash', tokenHash).maybeSingle();
    if (!reviewRequest) return response(404, { error: 'This review link is invalid or unavailable.' }, origin, appUrl);
    if (reviewRequest.status === 'pending' && new Date(reviewRequest.expires_at).getTime() <= Date.now()) {
      await admin.from('client_draft_review_requests').update({ status: 'expired' }).eq('id', reviewRequest.id);
      reviewRequest.status = 'expired';
    }

    if (['expired','revoked'].includes(reviewRequest.status)) {
      return response(200, { request: {
        status: reviewRequest.status,
        expiresAt: reviewRequest.expires_at,
        responseNote: null,
      } }, origin, appUrl);
    }

    const [{ data: draft }, { data: client }] = await Promise.all([
      admin.from('creator_draft_versions').select('id,deliverable_id,version_number,draft_url,creator_note')
        .eq('organization_id', reviewRequest.organization_id).eq('id', reviewRequest.draft_version_id).single(),
      admin.from('clients').select('brand_name,contact_name')
        .eq('organization_id', reviewRequest.organization_id).eq('id', reviewRequest.client_id).single(),
    ]);
    if (!draft || !client) return response(404, { error: 'The draft review details are unavailable.' }, origin, appUrl);
    const [{ data: deliverable }, { data: agencyReview }] = await Promise.all([
      admin.from('creator_deliverables').select('title,assignment_id')
        .eq('organization_id', reviewRequest.organization_id).eq('id', draft.deliverable_id).single(),
      admin.from('draft_review_decisions').select('decision')
        .eq('organization_id', reviewRequest.organization_id).eq('draft_version_id', draft.id)
        .eq('review_stage', 'Agency').maybeSingle(),
    ]);
    if (!deliverable || agencyReview?.decision !== 'Approved for Client Review') return response(409, { error: 'This draft is not available for client review.' }, origin, appUrl);
    const { data: assignment } = await admin.from('campaign_creator_assignments').select('campaign_id,creator_id')
      .eq('organization_id', reviewRequest.organization_id).eq('id', deliverable.assignment_id).single();
    const [{ data: campaign }, { data: creator }] = await Promise.all([
      admin.from('campaigns').select('name').eq('organization_id', reviewRequest.organization_id).eq('id', assignment?.campaign_id).single(),
      admin.from('creators').select('full_name').eq('organization_id', reviewRequest.organization_id).eq('id', assignment?.creator_id).single(),
    ]);
    return response(200, {
      request: {
        status: reviewRequest.status,
        expiresAt: reviewRequest.expires_at,
        responseNote: reviewRequest.response_note,
        clientName: client.brand_name,
        contactName: client.contact_name,
        campaignName: campaign?.name ?? 'Campaign',
        creatorName: creator?.full_name ?? 'Creator',
        deliverableTitle: deliverable.title,
        versionNumber: draft.version_number,
        draftUrl: draft.draft_url,
        creatorNote: draft.creator_note,
      },
    }, origin, appUrl);
  }

  if (body.action === 'respond') {
    if (!body.token || !['approved','changes_requested','rejected'].includes(body.decision ?? '')) {
      return response(400, { error: 'A valid review token and decision are required.' }, origin, appUrl);
    }
    if ((body.note ?? '').length > 2000) return response(400, { error: 'The note must be 2,000 characters or fewer.' }, origin, appUrl);
    const { data, error } = await admin.rpc('respond_to_client_draft_review_request', {
      p_token_hash: await sha256Hex(body.token),
      p_decision: body.decision,
      p_note: body.note?.trim() || null,
    });
    if (error) return response(409, { error: error.message || 'Your review could not be submitted.' }, origin, appUrl);
    return response(200, { result: data }, origin, appUrl);
  }

  return response(400, { error: 'Unknown action.' }, origin, appUrl);
});
