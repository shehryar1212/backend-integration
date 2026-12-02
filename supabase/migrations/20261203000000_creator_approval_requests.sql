begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.creator_approval_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  usage_right_id uuid not null,
  creator_id uuid not null,
  creator_name text not null,
  creator_email text not null,
  client_name text not null,
  asset_title text not null,
  terms_snapshot jsonb not null,
  token_hash text not null unique,
  status text not null default 'pending',
  response_note text,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  constraint creator_approval_status_check
    check (status in ('pending', 'approved', 'rejected', 'expired', 'revoked')),
  constraint creator_approval_expiry_check
    check (expires_at > created_at),
  constraint creator_approval_response_check
    check (
      (status = 'pending' and responded_at is null)
      or (status <> 'pending')
    ),
  constraint creator_approval_right_org_fkey
    foreign key (organization_id, usage_right_id)
    references public.usage_rights (organization_id, id)
    on delete cascade
);

create index creator_approval_requests_org_created_idx
  on public.creator_approval_requests (organization_id, created_at desc);
create index creator_approval_requests_pending_expiry_idx
  on public.creator_approval_requests (expires_at)
  where status = 'pending';

alter table public.creator_approval_requests enable row level security;

create policy creator_approval_requests_workspace_read
  on public.creator_approval_requests
  for select to authenticated
  using (public.is_org_member(organization_id) is true);

revoke all privileges on table public.creator_approval_requests from public, anon;
grant select on table public.creator_approval_requests to authenticated;

create or replace function public.create_creator_approval_request(
  p_usage_right_id uuid,
  p_expires_in_days integer default 14
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_creator_id uuid;
  v_creator_name text;
  v_creator_email text;
  v_client_name text;
  v_asset_title text;
  v_terms jsonb;
  v_token text;
  v_request_id uuid;
  v_expires_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to create an approval request.';
  end if;
  if p_expires_in_days is null or p_expires_in_days < 1 or p_expires_in_days > 30 then
    raise exception 'Approval link expiry must be between 1 and 30 days.';
  end if;

  select
    ur.organization_id,
    ur.creator_id,
    cr.full_name,
    cr.email,
    cl.brand_name,
    ca.title,
    jsonb_build_object(
      'permissionType', ur.permission_type,
      'platforms', ur.allowed_platforms,
      'usageTypes', ur.usage_types,
      'territory', ur.territory,
      'startDate', ur.start_date,
      'expirationDate', ur.expiration_date,
      'exclusivityTerms', ur.exclusivity_terms,
      'usageRestrictions', ur.usage_restrictions
    )
  into
    v_org_id, v_creator_id, v_creator_name, v_creator_email,
    v_client_name, v_asset_title, v_terms
  from public.usage_rights ur
  join public.creators cr
    on cr.id = ur.creator_id and cr.organization_id = ur.organization_id
  join public.clients cl
    on cl.id = ur.client_id and cl.organization_id = ur.organization_id
  join public.content_assets ca
    on ca.id = ur.content_asset_id and ca.organization_id = ur.organization_id
  where ur.id = p_usage_right_id
  limit 1;

  if v_org_id is null or public.is_org_member(v_org_id) is not true then
    raise exception 'Usage right not found in your workspace.';
  end if;
  if nullif(btrim(v_creator_email), '') is null then
    raise exception 'Add an email address to this creator before requesting approval.';
  end if;

  v_token :=
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '');
  v_expires_at := now() + make_interval(days => p_expires_in_days);

  insert into public.creator_approval_requests (
    organization_id, usage_right_id, creator_id, creator_name,
    creator_email, client_name, asset_title, terms_snapshot,
    token_hash, expires_at, created_by
  )
  values (
    v_org_id, p_usage_right_id, v_creator_id, v_creator_name,
    v_creator_email, v_client_name, v_asset_title, v_terms,
    encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
    v_expires_at, v_user_id
  )
  returning id into v_request_id;

  return jsonb_build_object(
    'request_id', v_request_id,
    'token', v_token,
    'expires_at', v_expires_at
  );
end;
$function$;

create or replace function public.get_creator_approval_request(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_result jsonb;
begin
  if p_token is null or length(p_token) < 64 or length(p_token) > 128 then
    return null;
  end if;

  select jsonb_build_object(
    'creator_name', r.creator_name,
    'client_name', r.client_name,
    'asset_title', r.asset_title,
    'terms', r.terms_snapshot,
    'status', case
      when r.status = 'pending' and r.expires_at <= now() then 'expired'
      else r.status
    end,
    'expires_at', r.expires_at,
    'responded_at', r.responded_at
  )
  into v_result
  from public.creator_approval_requests r
  where r.token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
  limit 1;

  if v_result is null then return null; end if;
  if v_result->>'status' = 'expired' then
    update public.creator_approval_requests
       set status = 'expired'
     where token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
       and status = 'pending';
  end if;

  return v_result;
end;
$function$;

create or replace function public.respond_to_creator_approval_request(
  p_token text,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_id uuid;
  v_status text;
begin
  if p_token is null or length(p_token) < 64 or length(p_token) > 128 then
    raise exception 'This approval link is invalid or has expired.';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Choose approve or reject.';
  end if;
  if length(coalesce(p_note, '')) > 2000 then
    raise exception 'The note must be 2,000 characters or fewer.';
  end if;

  update public.creator_approval_requests
     set status = p_decision,
         response_note = nullif(btrim(p_note), ''),
         responded_at = now()
   where token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
     and status = 'pending'
     and expires_at > now()
  returning id, status into v_id, v_status;

  if v_id is null then
    raise exception 'This approval link is invalid, expired, or has already been answered.';
  end if;

  return jsonb_build_object('status', v_status, 'responded_at', now());
end;
$function$;

revoke all on function public.create_creator_approval_request(uuid, integer) from public, anon;
grant execute on function public.create_creator_approval_request(uuid, integer) to authenticated;

revoke all on function public.get_creator_approval_request(text) from public;
grant execute on function public.get_creator_approval_request(text) to anon, authenticated;

revoke all on function public.respond_to_creator_approval_request(text, text, text) from public;
grant execute on function public.respond_to_creator_approval_request(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
