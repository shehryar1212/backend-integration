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

  let body: { action?: string; token?: string; deliverableId?: string; draftVersionId?: string; decision?: string; note?: string };
  try { body = await request.json(); } catch { return response(400, { error: 'Invalid request body.' }, origin, appUrl); }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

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
