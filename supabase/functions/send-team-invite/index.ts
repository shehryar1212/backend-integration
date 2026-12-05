import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

const ROLE_LABELS: Record<string, string> = {
  owner_admin: 'Owner / Admin',
  account_manager: 'Account Manager',
  media_buyer: 'Read-Only Media Buyer',
};

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  origin: string | null,
  appBaseUrl: string
) {
  const allowedOrigin = origin && origin === appBaseUrl ? origin : appBaseUrl;
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Access-Control-Allow-Origin': allowedOrigin },
  });
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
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
    return jsonResponse(403, { error: 'This app origin is not allowed to send workspace invites.' }, origin, appBaseUrl);
  }

  const authorization = request.headers.get('authorization');
  if (!authorization) {
    return jsonResponse(401, { error: 'Sign in to send a team invitation.' }, origin, appBaseUrl);
  }

  let body: { inviteId?: string; token?: string };
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: 'Invalid request body.' }, origin, appBaseUrl);
  }

  if (!body.inviteId || !body.token || body.token.length < 64 || body.token.length > 128) {
    return jsonResponse(400, { error: 'The invitation details are incomplete.' }, origin, appBaseUrl);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return jsonResponse(401, { error: 'Your session is invalid. Please sign in again.' }, origin, appBaseUrl);
  }

  const { data: invite, error: inviteError } = await userClient
    .from('organization_invites')
    .select('id, email, role, token_hash, status, expires_at, organizations(name)')
    .eq('id', body.inviteId)
    .maybeSingle();

  if (inviteError || !invite) {
    return jsonResponse(404, { error: 'Workspace invite not found or access denied.' }, origin, appBaseUrl);
  }
  if (invite.status !== 'pending' || new Date(invite.expires_at).getTime() <= Date.now()) {
    return jsonResponse(409, { error: 'This workspace invite is no longer pending.' }, origin, appBaseUrl);
  }
  if ((await sha256Hex(body.token)) !== invite.token_hash) {
    return jsonResponse(403, { error: 'Invite link validation failed.' }, origin, appBaseUrl);
  }

  const orgName =
    (invite.organizations as unknown as { name?: string } | null)?.name || 'Agency Workspace';
  const roleLabel = ROLE_LABELS[invite.role] || invite.role;
  const inviterName =
    typeof userData.user.user_metadata?.full_name === 'string' && userData.user.user_metadata.full_name.trim()
      ? userData.user.user_metadata.full_name.trim()
      : userData.user.email || 'A workspace administrator';

  const link = `${appBaseUrl}/team-invite?token=${encodeURIComponent(body.token)}`;

  const htmlContent = `
    <div style="font-family:Inter,Arial,sans-serif;color:#0f172a;max-width:600px;margin:0 auto;line-height:1.55">
      <h2 style="font-size:22px;color:#0f172a;margin-bottom:12px">You are invited to ${escapeHtml(orgName)}</h2>
      <p>${escapeHtml(inviterName)} has invited you to join <strong>${escapeHtml(orgName)}</strong> on Creator Rights Manager as <strong>${escapeHtml(roleLabel)}</strong>.</p>
      <p style="margin:28px 0">
        <a href="${escapeHtml(link)}" style="background:#1d4ed8;color:#ffffff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block">Accept workspace invitation</a>
      </p>
      <p style="font-size:13px;color:#475569">Use your email address <strong>${escapeHtml(invite.email)}</strong> when signing in or creating your account to activate your seat.</p>
      <p style="font-size:12px;color:#64748b">This invitation expires ${escapeHtml(new Date(invite.expires_at).toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC')}.</p>
    </div>`;

  const mailResponse = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-key': apiKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email: invite.email }],
      subject: `Workspace invitation: Join ${orgName} on Creator Rights Manager`,
      htmlContent,
    }),
  });

  if (!mailResponse.ok) {
    const errorText = await mailResponse.text();
    console.error('Brevo invite send failed:', mailResponse.status, errorText.slice(0, 500));
    return jsonResponse(
      502,
      { error: 'Brevo could not send the email. Copy the invite link manually from Settings.' },
      origin,
      appBaseUrl
    );
  }

  return jsonResponse(200, { sent: true }, origin, appBaseUrl);
});
