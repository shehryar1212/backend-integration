import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function jsonResponse(status: number, body: Record<string, unknown>, origin: string | null, appBaseUrl: string) {
  const allowedOrigin = origin && origin === appBaseUrl ? origin : appBaseUrl;
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Access-Control-Allow-Origin': allowedOrigin },
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] ?? character);
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (request) => {
  const appBaseUrl = Deno.env.get('APP_BASE_URL')?.replace(/\/$/, '') ?? '';
  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') {
    return new Response('ok', {
      headers: {
        ...corsHeaders,
        'Access-Control-Allow-Origin': origin && origin === appBaseUrl ? origin : appBaseUrl,
      },
    });
  }
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: 'Method not allowed.' }, origin, appBaseUrl);
  }

  const apiKey = Deno.env.get('BREVO_API_KEY');
  const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL');
  const senderName = Deno.env.get('BREVO_SENDER_NAME') || 'Creator Rights Manager';
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');

  if (!appBaseUrl || !apiKey || !senderEmail || !supabaseUrl || !supabaseAnonKey) {
    return jsonResponse(500, { error: 'Email service is not fully configured.' }, origin, appBaseUrl);
  }
  if (origin && origin !== appBaseUrl) {
    return jsonResponse(403, { error: 'This app origin is not allowed to send approval emails.' }, origin, appBaseUrl);
  }

  const authorization = request.headers.get('authorization');
  if (!authorization) {
    return jsonResponse(401, { error: 'Sign in to send an approval request.' }, origin, appBaseUrl);
  }

  let body: { requestId?: string; token?: string };
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: 'Invalid request body.' }, origin, appBaseUrl);
  }
  if (!body.requestId || !body.token || body.token.length < 64 || body.token.length > 128) {
    return jsonResponse(400, { error: 'The approval request details are incomplete.' }, origin, appBaseUrl);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return jsonResponse(401, { error: 'Your session is invalid. Please sign in again.' }, origin, appBaseUrl);
  }

  const { data: row, error: rowError } = await userClient
    .from('creator_approval_requests')
    .select('id, creator_email, creator_name, client_name, asset_title, terms_snapshot, token_hash, status, expires_at')
    .eq('id', body.requestId)
    .maybeSingle();

  if (rowError || !row) {
    return jsonResponse(404, { error: 'Approval request not found in your workspace.' }, origin, appBaseUrl);
  }
  if (row.status !== 'pending' || new Date(row.expires_at).getTime() <= Date.now()) {
    return jsonResponse(409, { error: 'This approval request is no longer pending.' }, origin, appBaseUrl);
  }
  if (await sha256Hex(body.token) !== row.token_hash) {
    return jsonResponse(403, { error: 'Approval link validation failed.' }, origin, appBaseUrl);
  }

  const link = `${appBaseUrl}/creator-approval?token=${encodeURIComponent(body.token)}`;
  const terms = row.terms_snapshot ?? {};
  const termsRows = [
    ['Permission type', terms.permissionType],
    ['Platforms', Array.isArray(terms.platforms) ? terms.platforms.join(', ') : ''],
    ['Usage', Array.isArray(terms.usageTypes) ? terms.usageTypes.join(', ') : ''],
    ['Territory', terms.territory],
    ['Start date', terms.startDate],
    ['Current end date', terms.expirationDate],
    ...(terms.approvalType === 'renewal' ? [['Proposed new end date', terms.proposedExpirationDate]] : []),
    ...(terms.renewalNotes ? [['Renewal note', terms.renewalNotes]] : []),
  ].filter((entry) => entry[1]);

  const termsHtml = termsRows.map(([label, value]) =>
    `<tr><td style="padding:8px 12px;color:#64748b;border-bottom:1px solid #e2e8f0">${escapeHtml(label)}</td><td style="padding:8px 12px;color:#0f172a;border-bottom:1px solid #e2e8f0">${escapeHtml(value)}</td></tr>`
  ).join('');

  const htmlContent = `
    <div style="font-family:Arial,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;line-height:1.5">
      <h2 style="font-size:22px">Usage permission review</h2>
      <p>Hello ${escapeHtml(row.creator_name)},</p>
      <p>${escapeHtml(row.client_name)} has requested your ${terms.approvalType === 'renewal' ? 'approval of a permission renewal for' : 'approval for'} the following content:</p>
      <p style="font-weight:600">${escapeHtml(row.asset_title)}</p>
      <table style="width:100%;border-collapse:collapse;margin:20px 0">${termsHtml}</table>
      <p>Please review the full terms and submit your response using the secure link below.</p>
      <p style="margin:28px 0"><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Review approval request</a></p>
      <p style="font-size:12px;color:#64748b">This link expires ${escapeHtml(new Date(row.expires_at).toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC')}.</p>
      <p style="font-size:12px;color:#64748b">Your response records an approval decision. It is not an electronic signature or identity verification.</p>
    </div>`;

  const mailResponse = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'accept': 'application/json',
      'api-key': apiKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email: row.creator_email, name: row.creator_name }],
      subject: `${terms.approvalType === 'renewal' ? 'Renewal approval requested' : 'Approval requested'}: ${row.asset_title}`,
      htmlContent,
    }),
  });

  if (!mailResponse.ok) {
    const errorText = await mailResponse.text();
    console.error('Brevo send failed:', mailResponse.status, errorText.slice(0, 500));
    return jsonResponse(502, { error: 'Brevo could not send the email. You can copy the approval link and send it manually.' }, origin, appBaseUrl);
  }

  return jsonResponse(200, { sent: true }, origin, appBaseUrl);
});
