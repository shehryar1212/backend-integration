import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const headers = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function respond(status: number, body: Record<string, unknown>, appUrl: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Access-Control-Allow-Origin': appUrl },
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
  if (request.method === 'OPTIONS') return new Response('ok', { headers: { ...headers, 'Access-Control-Allow-Origin': appUrl } });
  if (request.method !== 'POST') return respond(405, { error: 'Method not allowed.' }, appUrl);
  if (!appUrl || (origin && origin !== appUrl)) return respond(403, { error: 'This app origin is not allowed.' }, appUrl);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) return respond(500, { error: 'Creator workflow service is not configured.' }, appUrl);

  let body: {
    action?: string;
    assignmentId?: string;
    contractId?: string;
    signerName?: string;
    token?: string;
    decision?: string;
    note?: string;
    deliverableId?: string;
    draftUrl?: string;
    creatorNote?: string;
    finalUrl?: string;
    submissionId?: string;
    platform?: string;
    contentType?: string;
  };
  try { body = await request.json(); } catch { return respond(400, { error: 'Invalid request body.' }, appUrl); }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });


  if (body.action === 'revoke_invitation' || body.action === 'cancel_contract') {
    const authorization = request.headers.get('authorization');
    if (!authorization) return respond(401, { error: 'Sign in to manage this creator workflow.' }, appUrl);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return respond(401, { error: 'Your session is invalid.' }, appUrl);

    if (body.action === 'revoke_invitation') {
      if (!body.assignmentId) return respond(400, { error: 'A creator assignment is required.' }, appUrl);
      const { data: assignment } = await userClient.from('campaign_creator_assignments')
        .select('id,organization_id,status').eq('id', body.assignmentId).maybeSingle();
      if (!assignment) return respond(404, { error: 'Creator assignment not found.' }, appUrl);
      const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: assignment.organization_id });
      if (writable !== true) return respond(403, { error: 'You do not have permission to withdraw this invitation.' }, appUrl);
      if (assignment.status !== 'Pending Response') return respond(409, { error: 'This assignment is no longer awaiting a creator response.' }, appUrl);

      const { data: pendingInvite } = await admin.from('creator_assignment_invites').select('id')
        .eq('organization_id', assignment.organization_id).eq('assignment_id', assignment.id)
        .eq('status', 'pending').gt('expires_at', new Date().toISOString()).maybeSingle();
      if (!pendingInvite) return respond(409, { error: 'There is no active invitation to withdraw.' }, appUrl);
      const { data: updated, error: assignmentUpdateError } = await admin.from('campaign_creator_assignments')
        .update({ status: 'Withdrawn' }).eq('organization_id', assignment.organization_id)
        .eq('id', assignment.id).eq('status', 'Pending Response').select('id').maybeSingle();
      if (assignmentUpdateError || !updated) return respond(409, { error: 'The invitation could not be withdrawn.' }, appUrl);
      const { error: inviteUpdateError } = await admin.from('creator_assignment_invites')
        .update({ status: 'revoked' }).eq('id', pendingInvite.id).eq('status', 'pending');
      if (inviteUpdateError) return respond(409, { error: 'The assignment was withdrawn, but the invitation could not be revoked.' }, appUrl);
      return respond(200, { revoked: true }, appUrl);
    }

    if (!body.contractId) return respond(400, { error: 'A contract record is required.' }, appUrl);
    const { data: contract } = await userClient.from('creator_contracts')
      .select('id,organization_id,status').eq('id', body.contractId).maybeSingle();
    if (!contract) return respond(404, { error: 'Contract record not found.' }, appUrl);
    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: contract.organization_id });
    if (writable !== true) return respond(403, { error: 'You do not have permission to cancel this contract request.' }, appUrl);
    if (!['Sent','Viewed','Pending Signature'].includes(contract.status)) {
      return respond(409, { error: 'Only a pending creator acknowledgement can be cancelled.' }, appUrl);
    }
    const { data: updatedContract, error: contractUpdateError } = await admin.from('creator_contracts')
      .update({ status: 'Cancelled' }).eq('organization_id', contract.organization_id)
      .eq('id', contract.id).in('status', ['Sent','Viewed','Pending Signature']).select('id').maybeSingle();
    if (contractUpdateError || !updatedContract) return respond(409, { error: 'The contract request could not be cancelled.' }, appUrl);
    const { error: requestUpdateError } = await admin.from('creator_contract_signing_requests')
      .update({ status: 'revoked' }).eq('organization_id', contract.organization_id)
      .eq('contract_id', contract.id).eq('status', 'pending');
    if (requestUpdateError) return respond(409, { error: 'The contract was cancelled, but its signing link could not be revoked.' }, appUrl);
    return respond(200, { cancelled: true }, appUrl);
  }

  if (body.action === 'review_final_submission') {
    const authorization = request.headers.get('authorization');
    if (!authorization || !body.submissionId) return respond(401, { error: 'Sign in and select a final submission.' }, appUrl);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return respond(401, { error: 'Your session is invalid.' }, appUrl);
    const { data: submission } = await userClient.from('creator_final_submissions')
      .select('id,organization_id,status').eq('id', body.submissionId).maybeSingle();
    if (!submission) return respond(404, { error: 'Final submission not found.' }, appUrl);
    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: submission.organization_id });
    if (writable !== true) return respond(403, { error: 'You do not have permission to review final content.' }, appUrl);
    if (submission.status !== 'pending_review') return respond(409, { error: 'This final submission is no longer awaiting review.' }, appUrl);

    if (body.decision === 'changes_requested') {
      if ((body.note ?? '').length > 2000) return respond(400, { error: 'The review note must be 2,000 characters or fewer.' }, appUrl);
      const { data: updated, error } = await admin.from('creator_final_submissions').update({
        status: 'changes_requested', review_note: body.note?.trim() || null,
        reviewed_at: new Date().toISOString(), reviewed_by: userData.user.id,
      }).eq('id', submission.id).eq('status', 'pending_review').select('id').maybeSingle();
      if (error || !updated) return respond(409, { error: 'Could not record the correction request.' }, appUrl);
      return respond(200, { changesRequested: true }, appUrl);
    }

    if (body.decision === 'accepted') {
      if (!body.platform || !body.contentType) return respond(400, { error: 'Choose the content platform and type before accepting.' }, appUrl);
      const { data: assetId, error } = await admin.rpc('accept_creator_final_submission', {
        p_submission_id: submission.id, p_platform: body.platform, p_content_type: body.contentType,
      });
      if (error || !assetId) return respond(409, { error: error?.message || 'Could not accept the final submission.' }, appUrl);
      await admin.from('creator_final_submissions').update({ reviewed_by: userData.user.id }).eq('id', submission.id);
      return respond(200, { accepted: true, assetId }, appUrl);
    }
    return respond(400, { error: 'Choose accept or request corrections.' }, appUrl);
  }

  if (body.action === 'send_contract') {
    const authorization = request.headers.get('authorization');
    if (!authorization || !body.contractId) return respond(401, { error: 'Sign in and select a contract record.' }, appUrl);
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return respond(401, { error: 'Your session is invalid.' }, appUrl);
    const { data: contract, error: contractError } = await userClient.from('creator_contracts')
      .select('id,organization_id,assignment_id,status,terms_snapshot')
      .eq('id', body.contractId).maybeSingle();
    if (contractError || !contract) return respond(404, { error: 'Contract record not found.' }, appUrl);
    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: contract.organization_id });
    if (writable !== true) return respond(403, { error: 'You do not have permission to send this contract.' }, appUrl);
    if (contract.status !== 'Draft') return respond(409, { error: 'This contract has already entered its signing workflow.' }, appUrl);
    const { data: assignment } = await userClient.from('campaign_creator_assignments')
      .select('campaign_id,creator_id').eq('organization_id', contract.organization_id).eq('id', contract.assignment_id).single();
    const [{ data: creator }, { data: campaign }] = await Promise.all([
      userClient.from('creators').select('full_name,email').eq('organization_id', contract.organization_id).eq('id', assignment?.creator_id).single(),
      userClient.from('campaigns').select('name').eq('organization_id', contract.organization_id).eq('id', assignment?.campaign_id).single(),
    ]);
    if (!creator?.email) return respond(400, { error: 'Add an email address to this creator before sending the contract.' }, appUrl);
    const { data: pending } = await admin.from('creator_contract_signing_requests').select('id')
      .eq('organization_id', contract.organization_id).eq('contract_id', contract.id)
      .eq('status', 'pending').gt('expires_at', new Date().toISOString()).maybeSingle();
    if (pending) return respond(409, { error: 'A contract request is already pending.' }, appUrl);

    const token = makeToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: signingRequest, error: requestError } = await admin.from('creator_contract_signing_requests').insert({
      organization_id: contract.organization_id,
      contract_id: contract.id,
      token_hash: await sha256Hex(token),
      created_by: userData.user.id,
      expires_at: expiresAt,
    }).select('id').single();
    if (requestError || !signingRequest) return respond(500, { error: 'Could not create the contract request.' }, appUrl);

    const { error: statusError } = await admin.from('creator_contracts')
      .update({ status: 'Sent', expires_at: expiresAt }).eq('organization_id', contract.organization_id).eq('id', contract.id);
    if (statusError) {
      await admin.from('creator_contract_signing_requests').update({ status: 'revoked' }).eq('id', signingRequest.id);
      return respond(409, { error: statusError.message }, appUrl);
    }

    const mailKey = Deno.env.get('BREVO_API_KEY');
    const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
    const senderName = Deno.env.get('BREVO_SENDER_NAME') || 'Creator Rights Manager';
    if (!mailKey || !senderEmail) {
      await admin.from('creator_contract_signing_requests').update({ status: 'revoked' }).eq('id', signingRequest.id);
      await admin.from('creator_contracts').update({ status: 'Cancelled' }).eq('organization_id', contract.organization_id).eq('id', contract.id);
      return respond(500, { error: 'Email delivery is not configured.' }, appUrl);
    }

    const link = `${appUrl}/creator-contract?token=${encodeURIComponent(token)}`;
    const terms = contract.terms_snapshot ?? {};
    const termsText = String(terms.contractTerms ?? terms.summary ?? 'Please review the contract details with the agency.');
    const html = `
      <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;line-height:1.5">
        <h2 style="font-size:22px">Creator contract for review</h2>
        <p>Hello ${escapeHtml(creator.full_name)},</p>
        <p>Please review the contract record for ${escapeHtml(campaign?.name ?? 'your campaign')}.</p>
        <div style="padding:16px;background:#f8fafc;border-radius:8px;white-space:pre-wrap">${escapeHtml(termsText)}</div>
        <p><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Review contract</a></p>
        <p style="font-size:12px;color:#64748b">This acknowledgement link expires in seven days. It records your response and does not provide identity verification or certified electronic signature services.</p>
      </div>`;
    const mail = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { accept: 'application/json', 'api-key': mailKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: creator.email, name: creator.full_name }],
        subject: `Contract review: ${campaign?.name ?? 'Creator campaign'}`,
        htmlContent: html,
      }),
    });
    if (!mail.ok) {
      const detail = await mail.text();
      console.error('Creator contract email failed:', mail.status, detail.slice(0, 500));
      await admin.from('creator_contract_signing_requests').update({ status: 'revoked' }).eq('id', signingRequest.id);
      await admin.from('creator_contracts').update({ status: 'Cancelled' }).eq('organization_id', contract.organization_id).eq('id', contract.id);
      return respond(502, { error: 'The contract email could not be sent.' }, appUrl);
    }
    return respond(200, { sent: true, expiresAt }, appUrl);
  }

  if (body.action === 'send_invitation') {
    const authorization = request.headers.get('authorization');
    if (!authorization) return respond(401, { error: 'Sign in to invite a creator.' }, appUrl);
    if (!body.assignmentId) return respond(400, { error: 'A creator assignment is required.' }, appUrl);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) return respond(401, { error: 'Your session is invalid.' }, appUrl);

    const { data: assignment, error: assignmentError } = await userClient.from('campaign_creator_assignments')
      .select('id,organization_id,campaign_id,creator_id,status')
      .eq('id', body.assignmentId).maybeSingle();
    if (assignmentError || !assignment) return respond(404, { error: 'Creator assignment not found.' }, appUrl);
    const { data: writable } = await userClient.rpc('can_write_org', { p_organization_id: assignment.organization_id });
    if (writable !== true) return respond(403, { error: 'You do not have permission to invite creators.' }, appUrl);
    if (assignment.status === 'Pending Response') {
      const { data: staleInvite } = await admin.from('creator_assignment_invites').select('id,expires_at')
        .eq('organization_id', assignment.organization_id).eq('assignment_id', assignment.id)
        .eq('status', 'pending').maybeSingle();
      if (staleInvite && new Date(staleInvite.expires_at).getTime() <= Date.now()) {
        const { error: expireError } = await admin.from('creator_assignment_invites')
          .update({ status: 'expired' }).eq('id', staleInvite.id).eq('status', 'pending');
        if (expireError) return respond(409, { error: 'The expired invitation could not be closed. Try again.' }, appUrl);
        const { data: withdrawn, error: withdrawError } = await admin.from('campaign_creator_assignments')
          .update({ status: 'Withdrawn' }).eq('organization_id', assignment.organization_id)
          .eq('id', assignment.id).eq('status', 'Pending Response').select('id').maybeSingle();
        if (withdrawError || !withdrawn) return respond(409, { error: 'The expired assignment could not be updated. Refresh and try again.' }, appUrl);
        assignment.status = 'Withdrawn';
      }
    }
    if (!['Draft','Declined','Withdrawn'].includes(assignment.status)) return respond(409, { error: 'This assignment already has an active invitation or has been accepted.' }, appUrl);

    const [{ data: creator }, { data: campaign }] = await Promise.all([
      userClient.from('creators').select('full_name,email').eq('organization_id', assignment.organization_id).eq('id', assignment.creator_id).single(),
      userClient.from('campaigns').select('name').eq('organization_id', assignment.organization_id).eq('id', assignment.campaign_id).single(),
    ]);
    if (!creator?.email) return respond(400, { error: 'Add an email address to this creator before sending an invitation.' }, appUrl);

    const { data: existing } = await admin.from('creator_assignment_invites').select('id')
      .eq('organization_id', assignment.organization_id).eq('assignment_id', assignment.id)
      .eq('status', 'pending').gt('expires_at', new Date().toISOString()).maybeSingle();
    if (existing) return respond(409, { error: 'An invitation is already pending for this assignment.' }, appUrl);

    const token = makeToken();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: invite, error: insertError } = await admin.from('creator_assignment_invites').insert({
      organization_id: assignment.organization_id,
      assignment_id: assignment.id,
      token_hash: await sha256Hex(token),
      created_by: userData.user.id,
      expires_at: expiresAt,
    }).select('id').single();
    if (insertError || !invite) return respond(500, { error: 'Could not create the creator invitation.' }, appUrl);

    const firstStatus = await admin.from('campaign_creator_assignments').update({ status: 'Invited' })
      .eq('organization_id', assignment.organization_id).eq('id', assignment.id);
    if (firstStatus.error) {
      await admin.from('creator_assignment_invites').update({ status: 'revoked' }).eq('id', invite.id);
      return respond(409, { error: firstStatus.error.message }, appUrl);
    }
    const secondStatus = await admin.from('campaign_creator_assignments').update({ status: 'Pending Response' })
      .eq('organization_id', assignment.organization_id).eq('id', assignment.id);
    if (secondStatus.error) {
      await admin.from('creator_assignment_invites').update({ status: 'revoked' }).eq('id', invite.id);
      return respond(409, { error: secondStatus.error.message }, appUrl);
    }

    const mailKey = Deno.env.get('BREVO_API_KEY');
    const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
    const senderName = Deno.env.get('BREVO_SENDER_NAME') || 'Creator Rights Manager';
    if (!mailKey || !senderEmail) {
      await admin.from('creator_assignment_invites').update({ status: 'revoked' }).eq('id', invite.id);
      await admin.from('campaign_creator_assignments').update({ status: 'Withdrawn' })
        .eq('organization_id', assignment.organization_id).eq('id', assignment.id);
      return respond(500, { error: 'Email delivery is not configured.' }, appUrl);
    }

    const link = `${appUrl}/creator-workflow?token=${encodeURIComponent(token)}`;
    const html = `
      <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;line-height:1.5">
        <h2 style="font-size:22px">Campaign invitation</h2>
        <p>Hello ${escapeHtml(creator.full_name)},</p>
        <p>You have been invited to participate in the campaign <strong>${escapeHtml(campaign?.name ?? 'Campaign')}</strong>.</p>
        <p>Review the assignment and accept or decline using the secure link below.</p>
        <p><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Review invitation</a></p>
        <p style="font-size:12px;color:#64748b">This link expires in seven days.</p>
      </div>`;
    const mail = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { accept: 'application/json', 'api-key': mailKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: creator.email, name: creator.full_name }],
        subject: `Campaign invitation: ${campaign?.name ?? 'Campaign'}`,
        htmlContent: html,
      }),
    });
    if (!mail.ok) {
      const detail = await mail.text();
      console.error('Creator invitation email failed:', mail.status, detail.slice(0, 500));
      await admin.from('creator_assignment_invites').update({ status: 'revoked' }).eq('id', invite.id);
      await admin.from('campaign_creator_assignments').update({ status: 'Withdrawn' })
        .eq('organization_id', assignment.organization_id).eq('id', assignment.id);
      return respond(502, { error: 'The invitation email could not be sent.' }, appUrl);
    }
    return respond(200, { sent: true, expiresAt }, appUrl);
  }

  if (body.action === 'get_contract' || body.action === 'respond_contract') {
    if (!body.token || body.token.length < 64 || body.token.length > 128) return respond(400, { error: 'Invalid contract token.' }, appUrl);
    const contractTokenHash = await sha256Hex(body.token);
    const { data: signingRequest } = await admin.from('creator_contract_signing_requests')
      .select('id,organization_id,contract_id,status,expires_at,response_note,signer_name')
      .eq('token_hash', contractTokenHash).maybeSingle();
    if (!signingRequest) return respond(404, { error: 'This contract link is invalid or unavailable.' }, appUrl);

    if (body.action === 'respond_contract') {
      if (!['signed','rejected'].includes(body.decision ?? '')) return respond(400, { error: 'Choose sign or reject.' }, appUrl);
      if (body.signerName && body.signerName.length > 200) return respond(400, { error: 'Signer name is too long.' }, appUrl);
      if ((body.note ?? '').length > 2000) return respond(400, { error: 'The note must be 2,000 characters or fewer.' }, appUrl);
      const { data, error } = await admin.rpc('respond_to_creator_contract_request', {
        p_token_hash: contractTokenHash,
        p_decision: body.decision,
        p_signer_name: body.signerName?.trim() || null,
        p_note: body.note?.trim() || null,
      });
      if (error) return respond(409, { error: error.message }, appUrl);
      return respond(200, { result: data }, appUrl);
    }

    if (signingRequest.status === 'pending' && new Date(signingRequest.expires_at).getTime() <= Date.now()) {
      await admin.from('creator_contract_signing_requests').update({ status: 'expired' }).eq('id', signingRequest.id);
      await admin.from('creator_contracts').update({ status: 'Expired' })
        .eq('organization_id', signingRequest.organization_id).eq('id', signingRequest.contract_id)
        .in('status', ['Sent','Viewed','Pending Signature']);
      signingRequest.status = 'expired';
    } else if (signingRequest.status === 'pending') {
      const { data: contractRow } = await admin.from('creator_contracts').select('status,viewed_at')
        .eq('organization_id', signingRequest.organization_id).eq('id', signingRequest.contract_id).single();
      if (contractRow?.status === 'Sent' || contractRow?.status === 'Viewed') {
        const { error: viewedError } = await admin.from('creator_contracts').update({
          status: 'Pending Signature',
          viewed_at: contractRow.viewed_at ?? new Date().toISOString(),
        }).eq('organization_id', signingRequest.organization_id).eq('id', signingRequest.contract_id);
        if (viewedError) return respond(409, { error: 'Could not record that the contract was viewed.' }, appUrl);
      }
    }

    const { data: contract } = await admin.from('creator_contracts')
      .select('id,status,terms_snapshot,expires_at,signed_by_name,response_note,assignment_id')
      .eq('organization_id', signingRequest.organization_id).eq('id', signingRequest.contract_id).single();
    if (!contract) return respond(404, { error: 'Contract details are unavailable.' }, appUrl);
    if (
      signingRequest.status === 'expired' ||
      signingRequest.status === 'revoked' ||
      ['Expired', 'Cancelled', 'Superseded'].includes(contract.status)
    ) {
      return respond(200, {
        request: { status: signingRequest.status, expiresAt: signingRequest.expires_at, contractStatus: contract.status },
      }, appUrl);
    }
    const { data: assignment } = await admin.from('campaign_creator_assignments')
      .select('campaign_id,creator_id').eq('organization_id', signingRequest.organization_id).eq('id', contract.assignment_id).single();
    const [{ data: creator }, { data: campaign }] = await Promise.all([
      admin.from('creators').select('full_name').eq('organization_id', signingRequest.organization_id).eq('id', assignment?.creator_id).single(),
      admin.from('campaigns').select('name').eq('organization_id', signingRequest.organization_id).eq('id', assignment?.campaign_id).single(),
    ]);
    return respond(200, {
      request: {
        status: signingRequest.status,
        expiresAt: signingRequest.expires_at,
        contractStatus: contract.status,
        terms: contract.terms_snapshot ?? {},
        creatorName: creator?.full_name ?? 'Creator',
        campaignName: campaign?.name ?? 'Campaign',
        signedByName: contract.signed_by_name,
        responseNote: contract.response_note,
      },
    }, appUrl);
  }


  if (!body.token || body.token.length < 64 || body.token.length > 128) return respond(400, { error: 'Invalid invitation token.' }, appUrl);
  const tokenHash = await sha256Hex(body.token);
  const { data: invite } = await admin.from('creator_assignment_invites')
    .select('id,organization_id,assignment_id,status,expires_at')
    .eq('token_hash', tokenHash).maybeSingle();
  if (!invite) return respond(404, { error: 'This creator invitation is invalid or unavailable.' }, appUrl);

  if (body.action === 'get') {
    if (invite.status === 'pending' && new Date(invite.expires_at).getTime() <= Date.now()) {
      await admin.from('creator_assignment_invites').update({ status: 'expired' }).eq('id', invite.id);
      await admin.from('campaign_creator_assignments').update({ status: 'Withdrawn' })
        .eq('organization_id', invite.organization_id).eq('id', invite.assignment_id).eq('status', 'Pending Response');
      invite.status = 'expired';
    }
    if (invite.status === 'expired' || invite.status === 'revoked') {
      return respond(200, { inviteStatus: invite.status, expiresAt: invite.expires_at }, appUrl);
    }
    const { data: assignment } = await admin.from('campaign_creator_assignments')
      .select('id,campaign_id,creator_id,status').eq('organization_id', invite.organization_id).eq('id', invite.assignment_id).single();
    if (!assignment) return respond(404, { error: 'The assignment is no longer available.' }, appUrl);
    const [{ data: campaign }, { data: creator }, { data: deliverables }] = await Promise.all([
      admin.from('campaigns').select('name,start_date,end_date,intended_platforms,intended_usage_types,target_territory')
        .eq('organization_id', invite.organization_id).eq('id', assignment.campaign_id).single(),
      admin.from('creators').select('full_name').eq('organization_id', invite.organization_id).eq('id', assignment.creator_id).single(),
      admin.from('creator_deliverables').select('id,title,due_at,status')
        .eq('organization_id', invite.organization_id).eq('assignment_id', assignment.id).order('created_at'),
    ]);
    const deliverableIds = (deliverables ?? []).map((item: any) => item.id);
    let drafts: any[] = [];
    let reviews: any[] = [];
    let finalSubmissions: any[] = [];
    if (deliverableIds.length) {
      const { data: finalData } = await admin.from('creator_final_submissions')
        .select('id,deliverable_id,submission_number,final_url,creator_note,status,review_note,submitted_at')
        .eq('organization_id', invite.organization_id).in('deliverable_id', deliverableIds)
        .order('submission_number', { ascending: false });
      finalSubmissions = finalData ?? [];
      const { data } = await admin.from('creator_draft_versions').select('id,deliverable_id,version_number,submitted_at')
        .eq('organization_id', invite.organization_id).in('deliverable_id', deliverableIds)
        .order('version_number', { ascending: false });
      drafts = data ?? [];
      const draftIds = drafts.map((item) => item.id);
      if (draftIds.length) {
        const { data: reviewData } = await admin.from('draft_review_decisions').select('draft_version_id,decision,note,review_stage')
          .eq('organization_id', invite.organization_id).in('draft_version_id', draftIds);
        reviews = reviewData ?? [];
      }
    }
    const mappedDeliverables = (deliverables ?? []).map((item: any) => {
      const latestDraft = drafts.filter((draft) => draft.deliverable_id === item.id).sort((a,b) => b.version_number-a.version_number)[0];
      const agencyReview = latestDraft ? reviews.find((entry) => entry.draft_version_id === latestDraft.id && entry.review_stage === 'Agency') : null;
      const clientReview = latestDraft ? reviews.find((entry) => entry.draft_version_id === latestDraft.id && entry.review_stage === 'Client') : null;
      return {
        ...item,
        latestDraftVersion: latestDraft?.version_number ?? null,
        agencyDecision: agencyReview?.decision ?? null,
        agencyNote: agencyReview?.note ?? null,
        clientDecision: clientReview?.decision ?? null,
        clientNote: clientReview?.note ?? null,
        latestFinalSubmission: finalSubmissions.filter((entry) => entry.deliverable_id === item.id)
          .sort((a, b) => b.submission_number - a.submission_number)[0] ?? null,
      };
    });
    return respond(200, { inviteStatus: invite.status, expiresAt: invite.expires_at, assignment, campaign, creator, deliverables: mappedDeliverables }, appUrl);
  }

  if (body.action === 'respond') {
    if (!['accepted','declined'].includes(body.decision ?? '')) return respond(400, { error: 'Choose accept or decline.' }, appUrl);
    if ((body.note ?? '').length > 2000) return respond(400, { error: 'The note must be 2,000 characters or fewer.' }, appUrl);
    const { data, error } = await admin.rpc('respond_to_creator_assignment_invite', {
      p_token_hash: tokenHash, p_decision: body.decision, p_note: body.note?.trim() || null,
    });
    if (error) return respond(409, { error: error.message }, appUrl);
    return respond(200, { result: data }, appUrl);
  }

  if (body.action === 'start_deliverable') {
    if (invite.status !== 'accepted' || !body.deliverableId) return respond(403, { error: 'Accept the assignment before starting deliverables.' }, appUrl);
    const { data: deliverable } = await admin.from('creator_deliverables').select('id,status')
      .eq('organization_id', invite.organization_id).eq('assignment_id', invite.assignment_id).eq('id', body.deliverableId).single();
    if (!deliverable || deliverable.status !== 'Not Started') return respond(409, { error: 'This deliverable cannot be started.' }, appUrl);
    const { error } = await admin.from('creator_deliverables').update({ status: 'In Progress' })
      .eq('organization_id', invite.organization_id).eq('id', deliverable.id);
    if (error) return respond(409, { error: error.message }, appUrl);
    return respond(200, { started: true }, appUrl);
  }

  if (body.action === 'submit_draft') {
    if (invite.status !== 'accepted' || !body.deliverableId || !body.draftUrl) return respond(403, { error: 'Accept the assignment and provide a draft link.' }, appUrl);
    if (body.draftUrl.length > 2048) return respond(400, { error: 'The draft URL must be 2,048 characters or fewer.' }, appUrl);
    if ((body.creatorNote ?? '').length > 2000) return respond(400, { error: 'The creator note must be 2,000 characters or fewer.' }, appUrl);
    if (!/^https?:\/\//i.test(body.draftUrl.trim())) return respond(400, { error: 'Enter a valid draft URL.' }, appUrl);
    const { data: deliverable } = await admin.from('creator_deliverables').select('id,status')
      .eq('organization_id', invite.organization_id).eq('assignment_id', invite.assignment_id).eq('id', body.deliverableId).single();
    if (!deliverable || !['In Progress','Changes Requested','Rejected'].includes(deliverable.status)) return respond(409, { error: 'This deliverable is not ready for draft submission.' }, appUrl);
    const { data: previous } = await admin.from('creator_draft_versions').select('version_number')
      .eq('organization_id', invite.organization_id).eq('deliverable_id', deliverable.id)
      .order('version_number', { ascending: false }).limit(1);
    const versionNumber = (previous?.[0]?.version_number ?? 0) + 1;
    const { error } = await admin.from('creator_draft_versions').insert({
      organization_id: invite.organization_id,
      deliverable_id: deliverable.id,
      version_number: versionNumber,
      draft_url: body.draftUrl.trim(),
      creator_note: body.creatorNote?.trim() || null,
      submitted_by: null,
    });
    if (error) return respond(409, { error: error.message }, appUrl);
    return respond(200, { submitted: true, versionNumber }, appUrl);
  }

  if (body.action === 'submit_final') {
    if (invite.status !== 'accepted' || !body.deliverableId || !body.finalUrl) return respond(403, { error: 'Accept the assignment and provide the final content link.' }, appUrl);
    if (body.finalUrl.length > 2048) return respond(400, { error: 'The final URL must be 2,048 characters or fewer.' }, appUrl);
    if ((body.creatorNote ?? '').length > 2000) return respond(400, { error: 'The creator note must be 2,000 characters or fewer.' }, appUrl);
    if (!/^https?:\/\//i.test(body.finalUrl.trim())) return respond(400, { error: 'Enter a valid final content URL.' }, appUrl);
    const { data: deliverable } = await admin.from('creator_deliverables').select('id,status')
      .eq('organization_id', invite.organization_id).eq('assignment_id', invite.assignment_id).eq('id', body.deliverableId).single();
    if (!deliverable || deliverable.status !== 'Approved') return respond(409, { error: 'Final content can only be submitted after client approval.' }, appUrl);
    const { data, error } = await admin.rpc('submit_creator_final_submission', {
      p_organization_id: invite.organization_id, p_deliverable_id: deliverable.id,
      p_final_url: body.finalUrl.trim(), p_creator_note: body.creatorNote?.trim() || null,
    });
    if (error || !data) return respond(409, { error: error?.message || 'Could not submit final content.' }, appUrl);
    return respond(200, { submitted: true, submissionNumber: data.submissionNumber }, appUrl);
  }

  return respond(400, { error: 'Unknown action.' }, appUrl);
});
