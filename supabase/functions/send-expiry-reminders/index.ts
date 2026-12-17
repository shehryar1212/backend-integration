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

  // Supabase's Edge Function gateway verifies the JWT signature when
  // "Verify JWT" is enabled. Here, additionally restrict access to this
  // project's service_role JWT rather than comparing against a secret value.
  const authorization = request.headers.get('authorization') ?? '';
  const token = authorization.replace(/^Bearer\\s+/i, '');
  let claims: { role?: string; ref?: string } | null = null;
  try {
    const payload = token.split('.')[1];
    if (payload) {
      const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
      claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')));
    }
  } catch {
    claims = null;
  }

  const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
  if (claims?.role !== 'service_role' || claims?.ref !== projectRef) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const nowIso = new Date().toISOString();
  const [{ data: expiredContracts, error: contractExpiryError }, { data: expiredInvites, error: inviteExpiryError }, { error: clientReviewExpiryError }, { error: clientPortalExpiryError }, { error: campaignApprovalExpiryError }] = await Promise.all([
    supabase.from('creator_contracts').update({ status: 'Expired' })
      .in('status', ['Sent', 'Viewed', 'Pending Signature']).lte('expires_at', nowIso).select('id'),
    supabase.from('creator_assignment_invites').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso).select('organization_id,assignment_id'),
    supabase.from('client_draft_review_requests').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso),
    supabase.from('client_portal_invites').update({ status: 'Expired' })
      .eq('status', 'Invited').lte('expires_at', nowIso),
    supabase.from('client_campaign_approval_requests').update({ status: 'expired' })
      .eq('status', 'pending').lte('expires_at', nowIso),
  ]);
  if (contractExpiryError || inviteExpiryError || clientReviewExpiryError) {
    console.error('Unable to expire creator workflow records:',
      contractExpiryError?.message ?? inviteExpiryError?.message ?? clientReviewExpiryError?.message ?? clientPortalExpiryError?.message ?? campaignApprovalExpiryError?.message);
  }
  for (const invite of expiredInvites ?? []) {
    await supabase.from('campaign_creator_assignments').update({ status: 'Withdrawn' })
      .eq('organization_id', invite.organization_id).eq('id', invite.assignment_id).eq('status', 'Pending Response');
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
        .select('id, status')
        .eq('organization_id', workspace.organization_id)
        .eq('recipient_email', recipient)
        .eq('reminder_date', today)
        .maybeSingle();

      if (priorError) {
        console.error('Unable to check reminder delivery history:', priorError.message);
        failed++;
        continue;
      }
      if (prior?.status === 'sent' || prior?.status === 'processing') {
        skipped++;
        continue;
      }

      if (prior?.id) {
        const { error } = await supabase.from('email_reminder_deliveries')
          .update({ status: 'processing', event_count: items.length, error_message: null })
          .eq('id', prior.id);
        if (error) { failed++; continue; }
      } else {
        const { error } = await supabase.from('email_reminder_deliveries').insert({
          organization_id: workspace.organization_id,
          recipient_email: recipient,
          reminder_date: today,
          status: 'processing',
          event_count: items.length,
        });
        if (error) { failed++; continue; }
      }

      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { accept: 'application/json', 'api-key': brevoApiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: recipient }],
          subject: `Expiry reminders: ${items.length} record(s) need attention`,
          htmlContent,
        }),
      });

      if (!response.ok) {
        const errorText = (await response.text()).slice(0, 500);
        await supabase.from('email_reminder_deliveries').update({
          status: 'failed', error_message: `Brevo ${response.status}: ${errorText}`,
        }).eq('organization_id', workspace.organization_id).eq('recipient_email', recipient).eq('reminder_date', today);
        console.error('Brevo expiry reminder failed:', response.status, errorText);
        failed++;
        continue;
      }

      await supabase.from('email_reminder_deliveries').update({
        status: 'sent', sent_at: new Date().toISOString(), error_message: null,
      }).eq('organization_id', workspace.organization_id).eq('recipient_email', recipient).eq('reminder_date', today);
      sent++;
    }
  }

  return Response.json({ ok: true, date: today, sent, skipped, failed });
});
