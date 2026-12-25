import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

type ReminderItem = {
  kind: 'Usage right' | 'Spark Code';
  title: string;
  creator: string;
  client: string;
  expirationDate: string;
  daysLeft: number;
  detail: string;
};

const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character);

function daysBetween(date: string, today: string): number {
  const [y1, m1, d1] = date.split('-').map(Number);
  const [y2, m2, d2] = today.split('-').map(Number);
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86400000);
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed.' }, { status: 405 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const brevoApiKey = Deno.env.get('BREVO_API_KEY');
  const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
  const senderName = Deno.env.get('BREVO_SENDER_NAME') || 'Creator Rights Manager';
  const appBaseUrl = Deno.env.get('APP_BASE_URL')?.replace(/\/$/, '');

  if (!supabaseUrl || !serviceRoleKey || !brevoApiKey || !senderEmail || !appBaseUrl) {
    console.error('Expiry reminder function is missing required environment configuration.');
    return Response.json({ error: 'Email reminder service is not fully configured.' }, { status: 500 });
  }

  // Verify the scheduled request against the secret stored in Supabase Vault.
  // The Vault key may use a non-JWT format, so gateway JWT verification is disabled
  // for this endpoint and this service-role-only RPC performs the authentication.
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const authorization = request.headers.get('authorization') ?? '';
  const bearerToken = authorization.replace(/^Bearer\s+/i, '');
  const { data: cronAuthorized, error: cronAuthError } = await supabase.rpc(
    'verify_expiry_cron_token',
    { p_token: bearerToken },
  );
  if (cronAuthError || cronAuthorized !== true) {
    console.error('Expiry reminder request failed Vault token verification.');
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const nowIso = new Date().toISOString();
  const { data: expiringInvites, error: expiringInvitesError } = await supabase
    .from('creator_assignment_invites')
    .select('organization_id,assignment_id')
    .eq('status', 'pending')
    .lte('expires_at', nowIso);
  if (expiringInvitesError) {
    console.error('Unable to load expired creator invitations:', expiringInvitesError.message);
    return Response.json({ error: 'Unable to load expired creator invitations.' }, { status: 500 });
  }

  // Withdraw the assignment before expiring its invitation. If either step fails,
  // the pending invitation remains eligible for retry on the next scheduled run.
  for (const invite of expiringInvites ?? []) {
    const { error } = await supabase.from('campaign_creator_assignments').update({ status: 'Withdrawn' })
      .eq('organization_id', invite.organization_id).eq('id', invite.assignment_id).eq('status', 'Pending Response');
    if (error) {
      console.error('Unable to withdraw expired creator assignment:', error.message);
      return Response.json({ error: 'Unable to complete creator assignment expiry updates.' }, { status: 500 });
    }
  }

  const [
    { error: contractExpiryError },
    { error: contractSigningExpiryError },
    { error: creatorApprovalExpiryError },
    { error: inviteExpiryError },
    { error: clientReviewExpiryError },
    { error: clientPortalExpiryError },
    { error: campaignApprovalExpiryError },
  ] = await Promise.all([
    supabase.from('creator_contracts').update({ status: 'Expired' })
      .in('status', ['Sent', 'Viewed', 'Pending Signature']).lte('expires_at', nowIso).select('id'),
    supabase.from('creator_contract_signing_requests').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso),
    supabase.from('creator_approval_requests').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso),
    supabase.from('creator_assignment_invites').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso),
    supabase.from('client_draft_review_requests').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso),
    supabase.from('client_portal_invites').update({ status: 'Expired' })
      .eq('status', 'Invited').lte('expires_at', nowIso),
    supabase.from('client_campaign_approval_requests').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso),
  ]);
  const expiryErrors = [
    contractExpiryError,
    contractSigningExpiryError,
    creatorApprovalExpiryError,
    inviteExpiryError,
    clientReviewExpiryError,
    clientPortalExpiryError,
    campaignApprovalExpiryError,
  ].filter(Boolean);
  if (expiryErrors.length > 0) {
    console.error('Unable to expire workflow records:', expiryErrors.map((error) => error?.message));
    return Response.json({ error: 'Unable to complete workflow expiry updates.' }, { status: 500 });
  }

  const today = new Date().toISOString().slice(0, 10);
  const maxDate = addDays(today, 7);
  const { data: workspaces, error: workspaceError } = await supabase
    .from('workspace_settings')
    .select('organization_id, agency_name, email_reminders_enabled, email_reminder_recipients')
    .eq('email_reminders_enabled', true);

  if (workspaceError) {
    console.error('Unable to load email reminder settings:', workspaceError.message);
    return Response.json({ error: 'Unable to load reminder settings.' }, { status: 500 });
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const workspace of workspaces ?? []) {
    const recipients = [...new Set((workspace.email_reminder_recipients ?? [])
      .map((email: string) => String(email).trim().toLowerCase())
      .filter((email: string) => isEmail(email)))];

    if (recipients.length === 0) {
      skipped++;
      continue;
    }

    const [rightsResult, sparkResult] = await Promise.all([
      supabase.from('usage_rights')
        .select('id, creator_id, client_id, content_asset_id, permission_type, expiration_date, start_date')
        .eq('organization_id', workspace.organization_id)
        .gte('expiration_date', today)
        .lte('expiration_date', maxDate)
        .lte('start_date', today),
      supabase.from('spark_codes')
        .select('id, code, content_asset_id, expiration_date, start_date, status')
        .eq('organization_id', workspace.organization_id)
        .eq('status', 'Active')
        .gte('expiration_date', today)
        .lte('expiration_date', maxDate)
        .lte('start_date', today),
    ]);

    if (rightsResult.error || sparkResult.error) {
      console.error('Unable to load expiring records for workspace:', workspace.organization_id,
        rightsResult.error?.message ?? sparkResult.error?.message);
      failed++;
      continue;
    }

    const rights = rightsResult.data ?? [];
    const sparks = sparkResult.data ?? [];

    const assetIds = [...new Set([
      ...rights.map((row) => row.content_asset_id),
      ...sparks.map((row) => row.content_asset_id),
    ].filter(Boolean))];
    const assetsResult = assetIds.length
      ? await supabase.from('content_assets').select('id, title, client_id, creator_id').eq('organization_id', workspace.organization_id).in('id', assetIds)
      : { data: [], error: null };

    if (assetsResult.error) {
      console.error('Unable to load reminder assets for workspace:', workspace.organization_id, assetsResult.error.message);
      failed++;
      continue;
    }

    const assets = new Map((assetsResult.data ?? []).map((row: any) => [row.id, row]));
    const creatorIds = [...new Set([
      ...rights.map((row) => row.creator_id),
      ...(assetsResult.data ?? []).map((row: any) => row.creator_id),
    ].filter(Boolean))];
    const clientIds = [...new Set([
      ...rights.map((row) => row.client_id),
      ...(assetsResult.data ?? []).map((row: any) => row.client_id),
    ].filter(Boolean))];

    const [creatorsResult, clientsResult] = await Promise.all([
      creatorIds.length ? supabase.from('creators').select('id, full_name').eq('organization_id', workspace.organization_id).in('id', creatorIds) : Promise.resolve({ data: [], error: null }),
      clientIds.length ? supabase.from('clients').select('id, brand_name').eq('organization_id', workspace.organization_id).in('id', clientIds) : Promise.resolve({ data: [], error: null }),
    ]);

    if (creatorsResult.error || clientsResult.error) {
      console.error('Unable to load reminder people for workspace:', workspace.organization_id);
      failed++;
      continue;
    }

    const creators = new Map((creatorsResult.data ?? []).map((row: any) => [row.id, row.full_name]));
    const clients = new Map((clientsResult.data ?? []).map((row: any) => [row.id, row.brand_name]));

    const items: ReminderItem[] = [];
    for (const right of rights) {
      const daysLeft = daysBetween(right.expiration_date, today);
      if (![7, 1, 0].includes(daysLeft)) continue;
      const asset: any = assets.get(right.content_asset_id);
      items.push({
        kind: 'Usage right',
        title: asset?.title ?? right.permission_type ?? 'Usage right',
        creator: String(creators.get(right.creator_id) ?? 'Creator'),
        client: String(clients.get(right.client_id) ?? 'Client'),
        expirationDate: right.expiration_date,
        daysLeft,
        detail: right.permission_type ?? 'Creator permission',
      });
    }

    for (const spark of sparks) {
      const daysLeft = daysBetween(spark.expiration_date, today);
      if (![7, 1, 0].includes(daysLeft)) continue;
      const asset: any = assets.get(spark.content_asset_id);
      items.push({
        kind: 'Spark Code',
        title: asset?.title ?? 'Spark Code authorization',
        creator: String(creators.get((asset as any)?.creator_id) ?? 'Creator'),
        client: String(clients.get((asset as any)?.client_id) ?? 'Client'),
        expirationDate: spark.expiration_date,
        daysLeft,
        detail: spark.code ? `Code: ${spark.code}` : 'TikTok Spark Ads authorization',
      });
    }

    if (items.length === 0) {
      skipped++;
      continue;
    }

    const urgency = (days: number) => days === 0 ? 'Expires today' : days === 1 ? 'Expires tomorrow' : 'Expires in 7 days';
    const rows = items.sort((a, b) => a.daysLeft - b.daysLeft).map((item) =>
      `<tr>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(item.kind)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(item.title)}<br><span style="color:#64748b;font-size:12px">${escapeHtml(item.detail)}</span></td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(item.creator)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(item.client)}</td>
        <td style="padding:10px;border-bottom:1px solid #e2e8f0">${escapeHtml(item.expirationDate)}<br><strong>${urgency(item.daysLeft)}</strong></td>
      </tr>`
    ).join('');

    const htmlContent = `<div style="font-family:Arial,sans-serif;color:#0f172a;max-width:760px;margin:0 auto;line-height:1.5">
      <h2 style="font-size:22px;margin-bottom:4px">Expiry reminders</h2>
      <p style="color:#64748b;margin-top:0">${escapeHtml(workspace.agency_name ?? 'Your agency')} · ${escapeHtml(today)}</p>
      <p>${items.length} permission or authorization record(s) need attention.</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="text-align:left;background:#f8fafc"><th style="padding:10px">Type</th><th style="padding:10px">Content</th><th style="padding:10px">Creator</th><th style="padding:10px">Client</th><th style="padding:10px">Expiration</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin:24px 0"><a href="${escapeHtml(appBaseUrl)}" style="background:#4f46e5;color:#fff;padding:11px 18px;border-radius:6px;text-decoration:none;display:inline-block">Open Creator Rights Manager</a></p>
      <p style="font-size:11px;color:#64748b">You receive this email because this address is listed in your workspace email reminder settings.</p>
    </div>`;

    for (const recipient of recipients) {
      const { data: prior, error: priorError } = await supabase.from('email_reminder_deliveries')
        .select('id, status, processing_started_at')
        .eq('organization_id', workspace.organization_id)
        .eq('recipient_email', recipient)
        .eq('reminder_date', today)
        .maybeSingle();

      if (priorError) {
        console.error('Unable to check reminder delivery history:', priorError.message);
        failed++;
        continue;
      }
      if (prior?.status === 'sent') {
        skipped++;
        continue;
      }

      const staleProcessingBefore = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      let deliveryId: string | null = null;
      if (prior?.id) {
        const canRetry = prior.status === 'failed'
          || (prior.status === 'processing' && prior.processing_started_at < staleProcessingBefore);
        if (!canRetry) {
          skipped++;
          continue;
        }

        const { data: claimed, error } = await supabase.from('email_reminder_deliveries')
          .update({
            status: 'processing',
            event_count: items.length,
            error_message: null,
            processing_started_at: new Date().toISOString(),
            sent_at: null,
          })
          .eq('id', prior.id)
          .eq('status', prior.status)
          .eq('processing_started_at', prior.processing_started_at)
          .select('id')
          .maybeSingle();
        if (error) {
          console.error('Unable to reclaim reminder delivery:', error.message);
          failed++;
          continue;
        }
        if (!claimed) {
          skipped++;
          continue;
        }
        deliveryId = claimed.id;
      } else {
        const { data: created, error } = await supabase.from('email_reminder_deliveries').insert({
          organization_id: workspace.organization_id,
          recipient_email: recipient,
          reminder_date: today,
          status: 'processing',
          event_count: items.length,
        }).select('id').maybeSingle();
        if (error) {
          if (error.code === '23505') {
            skipped++;
            continue;
          }
          console.error('Unable to claim reminder delivery:', error.message);
          failed++;
          continue;
        }
        deliveryId = created?.id ?? null;
        if (!deliveryId) {
          failed++;
          continue;
        }
      }

      let response: Response;
      try {
        response = await fetch('https://api.brevo.com/v3/smtp/email', {
          method: 'POST',
          headers: { accept: 'application/json', 'api-key': brevoApiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            sender: { name: senderName, email: senderEmail },
            to: [{ email: recipient }],
            subject: `Expiry reminders: ${items.length} record(s) need attention`,
            htmlContent,
          }),
        });
      } catch (sendError) {
        const message = sendError instanceof Error ? sendError.message : 'Network error while sending reminder.';
        const { error: markError } = await supabase.from('email_reminder_deliveries').update({
          status: 'failed', error_message: message.slice(0, 500),
        }).eq('id', deliveryId);
        if (markError) console.error('Unable to record failed reminder delivery:', markError.message);
        console.error('Brevo expiry reminder request failed:', message);
        failed++;
        continue;
      }

      if (!response.ok) {
        const errorText = (await response.text()).slice(0, 500);
        const { error: markError } = await supabase.from('email_reminder_deliveries').update({
          status: 'failed', error_message: `Brevo ${response.status}: ${errorText}`,
        }).eq('id', deliveryId);
        if (markError) console.error('Unable to record failed reminder delivery:', markError.message);
        console.error('Brevo expiry reminder failed:', response.status, errorText);
        failed++;
        continue;
      }

      const { error: sentError } = await supabase.from('email_reminder_deliveries').update({
        status: 'sent', sent_at: new Date().toISOString(), error_message: null,
      }).eq('id', deliveryId);
      if (sentError) {
        console.error('Email was accepted but delivery history could not be marked sent:', sentError.message);
        failed++;
        continue;
      }
      sent++;
    }
  }

  return Response.json({ ok: true, date: today, sent, skipped, failed });
});
