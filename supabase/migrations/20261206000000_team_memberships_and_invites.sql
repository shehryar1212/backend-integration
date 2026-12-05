begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

do $preflight$
begin
  if to_regclass('public.memberships') is null then
    raise exception 'Expected public.memberships to exist.';
  end if;
  if to_regclass('public.organizations') is null then
    raise exception 'Expected public.organizations to exist.';
  end if;
  if to_regprocedure('public.is_org_member(uuid)') is null then
    raise exception 'Expected public.is_org_member(uuid) to exist.';
  end if;
end;
$preflight$;

alter table public.memberships
  add column if not exists role text not null default 'owner_admin',
  add column if not exists created_at timestamptz not null default now();

alter table public.memberships
  drop constraint if exists memberships_role_check;
update public.memberships
set role = 'owner_admin'
where role = 'owner';

alter table public.memberships
  add constraint memberships_role_check
  check (role in ('owner_admin', 'account_manager', 'media_buyer'));

do $memberships_unique_key$
declare
  v_memberships oid := 'public.memberships'::regclass;
  v_key_columns smallint[];
begin
  select array_agg(att.attnum::smallint order by expected.ordinality)
    into v_key_columns
    from unnest(array['organization_id', 'user_id']::text[])
      with ordinality as expected(column_name, ordinality)
    join pg_catalog.pg_attribute as att
      on att.attrelid = v_memberships
     and att.attname = expected.column_name
     and att.attnum > 0
     and not att.attisdropped;

  if array_length(v_key_columns, 1) = 2
     and not exists (
       select 1
         from pg_catalog.pg_constraint as con
        where con.conrelid = v_memberships
          and con.contype in ('p', 'u')
          and con.conkey = v_key_columns
     ) then
    alter table public.memberships
      add constraint memberships_organization_id_user_id_key
      unique (organization_id, user_id);
  end if;
end;
$memberships_unique_key$;

create or replace function public.org_member_role(p_organization_id uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $function$
  select m.role
    from public.memberships as m
   where m.organization_id = p_organization_id
     and m.user_id = auth.uid()
   limit 1;
$function$;

create or replace function public.can_write_org(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $function$
  select coalesce(
    public.org_member_role(p_organization_id) in ('owner_admin', 'account_manager'),
    false
  );
$function$;

create or replace function public.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $function$
  select coalesce(public.org_member_role(p_organization_id) = 'owner_admin', false);
$function$;

revoke all on function public.org_member_role(uuid) from public, anon;
grant execute on function public.org_member_role(uuid) to authenticated;

revoke all on function public.can_write_org(uuid) from public, anon;
grant execute on function public.can_write_org(uuid) to authenticated;

revoke all on function public.is_org_admin(uuid) from public, anon;
grant execute on function public.is_org_admin(uuid) to authenticated;

alter table public.memberships enable row level security;

drop policy if exists memberships_org_member_read on public.memberships;
create policy memberships_org_member_read
  on public.memberships
  as permissive
  for select
  to authenticated
  using (public.is_org_member(organization_id) is true);

-- Use a SECURITY DEFINER helper to avoid querying the RLS-protected
-- memberships table from its own INSERT policy. The advisory lock serializes
-- first-member claims for the same organization.
create or replace function public.is_first_org_membership(p_organization_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
begin
  if p_organization_id is null then
    return false;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_organization_id::text, 0)
  );

  return not exists (
    select 1
      from public.memberships as existing_member
     where existing_member.organization_id = p_organization_id
  );
end;
$function$;

revoke all on function public.is_first_org_membership(uuid) from public, anon;
grant execute on function public.is_first_org_membership(uuid) to authenticated;

drop policy if exists memberships_restrict_direct_insert on public.memberships;
create policy memberships_restrict_direct_insert
  on public.memberships
  as restrictive
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and role = 'owner_admin'
    and public.is_first_org_membership(organization_id) is true
  );

drop policy if exists memberships_restrict_direct_update on public.memberships;
create policy memberships_restrict_direct_update
  on public.memberships
  as restrictive
  for update
  to authenticated
  using (false)
  with check (false);

drop policy if exists memberships_restrict_direct_delete on public.memberships;
create policy memberships_restrict_direct_delete
  on public.memberships
  as restrictive
  for delete
  to authenticated
  using (false);

create table if not exists public.organization_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role text not null,
  token_hash text not null unique,
  status text not null default 'pending',
  invited_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid,
  constraint organization_invites_role_check
    check (role in ('owner_admin', 'account_manager', 'media_buyer')),
  constraint organization_invites_status_check
    check (status in ('pending', 'accepted', 'revoked', 'expired')),
  constraint organization_invites_email_check
    check (length(btrim(email)) > 3 and email = lower(btrim(email))),
  constraint organization_invites_expiry_check
    check (expires_at > created_at)
);

create unique index if not exists organization_invites_one_pending_email_idx
  on public.organization_invites (organization_id, email)
  where status = 'pending';

create index if not exists organization_invites_org_created_idx
  on public.organization_invites (organization_id, created_at desc);

alter table public.organization_invites enable row level security;

revoke all on table public.organization_invites from public, anon;
grant select on table public.organization_invites to authenticated;

drop policy if exists organization_invites_admin_read on public.organization_invites;
create policy organization_invites_admin_read
  on public.organization_invites
  as permissive
  for select
  to authenticated
  using (public.is_org_admin(organization_id) is true);

create or replace function public.get_workspace_members(p_organization_id uuid)
returns table (
  user_id uuid,
  email text,
  full_name text,
  role text,
  joined_at timestamptz,
  is_current_user boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if public.is_org_member(p_organization_id) is not true then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;

  return query
  select
    m.user_id,
    coalesce(u.email, '')::text as email,
    coalesce(
      nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(u.raw_user_meta_data->>'name'), ''),
      nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
      'Workspace Member'
    )::text as full_name,
    m.role,
    m.created_at as joined_at,
    (m.user_id = v_user_id) as is_current_user
  from public.memberships as m
  join auth.users as u on u.id = m.user_id
  where m.organization_id = p_organization_id
  order by
    case m.role
      when 'owner_admin' then 1
      when 'account_manager' then 2
      else 3
    end,
    m.created_at asc;
end;
$function$;

create or replace function public.create_organization_invite(
  p_organization_id uuid,
  p_email text,
  p_role text default 'account_manager',
  p_expires_in_days integer default 7
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text;
  v_invite_id uuid;
  v_expires_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if public.is_org_admin(p_organization_id) is not true then
    raise exception 'Only an Owner / Admin can invite team members.' using errcode = '42501';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid teammate email address.';
  end if;
  if p_role not in ('owner_admin', 'account_manager', 'media_buyer') then
    raise exception 'Select a valid workspace role.';
  end if;
  if p_expires_in_days is null or p_expires_in_days < 1 or p_expires_in_days > 30 then
    raise exception 'Invite expiration must be between 1 and 30 days.';
  end if;

  if exists (
    select 1
      from public.memberships as m
      join auth.users as u on u.id = m.user_id
     where m.organization_id = p_organization_id
       and lower(btrim(coalesce(u.email, ''))) = v_email
  ) then
    raise exception 'This email already belongs to a member in your workspace.';
  end if;

  update public.organization_invites
     set status = 'revoked'
   where organization_id = p_organization_id
     and email = v_email
     and status = 'pending';

  v_token :=
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '') ||
    replace(gen_random_uuid()::text, '-', '');
  v_expires_at := now() + make_interval(days => p_expires_in_days);

  insert into public.organization_invites (
    organization_id,
    email,
    role,
    token_hash,
    expires_at,
    invited_by
  )
  values (
    p_organization_id,
    v_email,
    p_role,
    encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
    v_expires_at,
    v_user_id
  )
  returning id into v_invite_id;

  return jsonb_build_object(
    'invite_id', v_invite_id,
    'token', v_token,
    'email', v_email,
    'role', p_role,
    'expires_at', v_expires_at
  );
end;
$function$;

create or replace function public.revoke_organization_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_invite public.organization_invites%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;

  select *
    into v_invite
    from public.organization_invites
   where id = p_invite_id
   for update;

  if not found or public.is_org_admin(v_invite.organization_id) is not true then
    raise exception 'Invite not found or only an Owner / Admin can revoke invites.' using errcode = '42501';
  end if;

  update public.organization_invites
     set status = 'revoked'
   where id = p_invite_id
     and status = 'pending';
end;
$function$;

create or replace function public.get_organization_invite(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_hash text;
  v_result jsonb;
begin
  if p_token is null or length(p_token) < 64 or length(p_token) > 128 then
    return null;
  end if;

  v_hash := encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex');

  select jsonb_build_object(
    'organization_name', org.name,
    'email', inv.email,
    'role', inv.role,
    'status', case
      when inv.status = 'pending' and inv.expires_at <= now() then 'expired'
      else inv.status
    end,
    'expires_at', inv.expires_at,
    'accepted_at', inv.accepted_at
  )
  into v_result
  from public.organization_invites as inv
  join public.organizations as org on org.id = inv.organization_id
  where inv.token_hash = v_hash
  limit 1;

  if v_result is null then
    return null;
  end if;

  if v_result->>'status' = 'expired' then
    update public.organization_invites
       set status = 'expired'
     where token_hash = v_hash
       and status = 'pending';
  end if;

  return v_result;
end;
$function$;

create or replace function public.accept_organization_invite(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_caller_email text;
  v_hash text;
  v_invite public.organization_invites%rowtype;
  v_org_name text;
begin
  if v_user_id is null then
    raise exception 'Sign in or create an account to accept this workspace invite.' using errcode = '42501';
  end if;
  if p_token is null or length(p_token) < 64 or length(p_token) > 128 then
    raise exception 'This invite link is invalid or has expired.';
  end if;

  select lower(btrim(coalesce(u.email, '')))
    into v_caller_email
    from auth.users as u
   where u.id = v_user_id;

  v_hash := encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex');

  select *
    into v_invite
    from public.organization_invites
   where token_hash = v_hash
   for update;

  if not found or v_invite.status <> 'pending' or v_invite.expires_at <= now() then
    if found and v_invite.status = 'pending' and v_invite.expires_at <= now() then
      update public.organization_invites
         set status = 'expired'
       where id = v_invite.id;
    end if;
    raise exception 'This invite link is invalid, expired, or has already been used.';
  end if;

  if v_caller_email = '' or v_caller_email <> lower(btrim(v_invite.email)) then
    raise exception 'Sign in with % to accept this workspace invitation.', v_invite.email
      using errcode = '42501';
  end if;

  insert into public.memberships (organization_id, user_id, role)
  values (v_invite.organization_id, v_user_id, v_invite.role)
  on conflict (organization_id, user_id) do nothing;

  update public.organization_invites
     set status = 'accepted',
         accepted_at = now(),
         accepted_by = v_user_id
   where id = v_invite.id;

  select name
    into v_org_name
    from public.organizations
   where id = v_invite.organization_id;

  return jsonb_build_object(
    'organization_id', v_invite.organization_id,
    'organization_name', coalesce(v_org_name, 'Agency Workspace'),
    'role', v_invite.role
  );
end;
$function$;

create or replace function public.update_organization_member_role(
  p_organization_id uuid,
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_current_role text;
  v_other_owners integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if public.is_org_admin(p_organization_id) is not true then
    raise exception 'Only an Owner / Admin can change team member roles.' using errcode = '42501';
  end if;
  if p_role not in ('owner_admin', 'account_manager', 'media_buyer') then
    raise exception 'Select a valid workspace role.';
  end if;

  perform 1
    from public.memberships
   where organization_id = p_organization_id
   order by user_id
   for update;

  select role
    into v_current_role
    from public.memberships
   where organization_id = p_organization_id
     and user_id = p_user_id;

  if not found then
    raise exception 'Team member could not be found in this workspace.';
  end if;

  if v_current_role = 'owner_admin' and p_role <> 'owner_admin' then
    select count(*)
      into v_other_owners
      from public.memberships
     where organization_id = p_organization_id
       and role = 'owner_admin'
       and user_id <> p_user_id;

    if v_other_owners < 1 then
      raise exception 'Assign another Owner / Admin before changing the sole owner role.';
    end if;
  end if;

  update public.memberships
     set role = p_role
   where organization_id = p_organization_id
     and user_id = p_user_id;
end;
$function$;

create or replace function public.remove_organization_member(
  p_organization_id uuid,
  p_user_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_target_role text;
  v_other_owners integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.' using errcode = '42501';
  end if;
  if public.is_org_admin(p_organization_id) is not true then
    raise exception 'Only an Owner / Admin can remove team seats.' using errcode = '42501';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot remove your own active seat.';
  end if;

  perform 1
    from public.memberships
   where organization_id = p_organization_id
   order by user_id
   for update;

  select role
    into v_target_role
    from public.memberships
   where organization_id = p_organization_id
     and user_id = p_user_id;

  if not found then
    raise exception 'Team member could not be found in this workspace.';
  end if;

  if v_target_role = 'owner_admin' then
    select count(*)
      into v_other_owners
      from public.memberships
     where organization_id = p_organization_id
       and role = 'owner_admin'
       and user_id <> p_user_id;

    if v_other_owners < 1 then
      raise exception 'Cannot remove the sole Owner / Admin from the workspace.';
    end if;
  end if;

  delete from public.memberships
   where organization_id = p_organization_id
     and user_id = p_user_id;
end;
$function$;

revoke all on function public.get_workspace_members(uuid) from public, anon;
grant execute on function public.get_workspace_members(uuid) to authenticated;

revoke all on function public.create_organization_invite(uuid, text, text, integer) from public, anon;
grant execute on function public.create_organization_invite(uuid, text, text, integer) to authenticated;

revoke all on function public.revoke_organization_invite(uuid) from public, anon;
grant execute on function public.revoke_organization_invite(uuid) to authenticated;

revoke all on function public.get_organization_invite(text) from public;
grant execute on function public.get_organization_invite(text) to anon, authenticated;

revoke all on function public.accept_organization_invite(text) from public, anon;
grant execute on function public.accept_organization_invite(text) to authenticated;

revoke all on function public.update_organization_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.update_organization_member_role(uuid, uuid, text) to authenticated;

revoke all on function public.remove_organization_member(uuid, uuid) from public, anon;
grant execute on function public.remove_organization_member(uuid, uuid) to authenticated;

-- Restrictive RLS write enforcement: Read-Only Media Buyer can read & mark own notifications,
-- Account Manager can write workspace data, and only Owner / Admin can alter workspace_settings.
do $rbac_write_guards$
declare
  v_table text;
  v_tables text[] := array[
    'clients',
    'creators',
    'creator_clients',
    'content_assets',
    'usage_rights',
    'rights_versions',
    'campaigns',
    'campaign_assets',
    'documents',
    'spark_codes',
    'creator_approval_requests'
  ];
begin
  foreach v_table in array v_tables loop
    if to_regclass(format('public.%I', v_table)) is not null then
      execute format('drop policy if exists %I on public.%I', v_table || '_rbac_insert_guard', v_table);
      execute format(
        'create policy %I on public.%I as restrictive for insert to authenticated with check (public.can_write_org(organization_id) is true)',
        v_table || '_rbac_insert_guard',
        v_table
      );

      execute format('drop policy if exists %I on public.%I', v_table || '_rbac_update_guard', v_table);
      execute format(
        'create policy %I on public.%I as restrictive for update to authenticated using (public.can_write_org(organization_id) is true) with check (public.can_write_org(organization_id) is true)',
        v_table || '_rbac_update_guard',
        v_table
      );

      execute format('drop policy if exists %I on public.%I', v_table || '_rbac_delete_guard', v_table);
      execute format(
        'create policy %I on public.%I as restrictive for delete to authenticated using (public.can_write_org(organization_id) is true)',
        v_table || '_rbac_delete_guard',
        v_table
      );
    end if;
  end loop;
end;
$rbac_write_guards$;

drop policy if exists workspace_settings_rbac_insert_guard on public.workspace_settings;
create policy workspace_settings_rbac_insert_guard
  on public.workspace_settings
  as restrictive
  for insert
  to authenticated
  with check (public.is_org_admin(organization_id) is true);

drop policy if exists workspace_settings_rbac_update_guard on public.workspace_settings;
create policy workspace_settings_rbac_update_guard
  on public.workspace_settings
  as restrictive
  for update
  to authenticated
  using (public.is_org_admin(organization_id) is true)
  with check (public.is_org_admin(organization_id) is true);

drop policy if exists workspace_settings_rbac_delete_guard on public.workspace_settings;
create policy workspace_settings_rbac_delete_guard
  on public.workspace_settings
  as restrictive
  for delete
  to authenticated
  using (public.is_org_admin(organization_id) is true);

drop policy if exists documents_storage_rbac_insert_guard on storage.objects;
create policy documents_storage_rbac_insert_guard
  on storage.objects
  as restrictive
  for insert
  to authenticated
  with check (
    bucket_id <> 'creator-rights-documents'
    or exists (
      select 1
        from public.documents as document
       where document.organization_id::text = split_part(storage.objects.name, '/', 1)
         and document.id::text = split_part(storage.objects.name, '/', 2)
         and document.storage_path = storage.objects.name
         and public.can_write_org(document.organization_id) is true
    )
  );

drop policy if exists documents_storage_rbac_delete_guard on storage.objects;
create policy documents_storage_rbac_delete_guard
  on storage.objects
  as restrictive
  for delete
  to authenticated
  using (
    bucket_id <> 'creator-rights-documents'
    or exists (
      select 1
        from public.documents as document
       where document.organization_id::text = split_part(storage.objects.name, '/', 1)
         and document.id::text = split_part(storage.objects.name, '/', 2)
         and document.storage_path = storage.objects.name
         and public.can_write_org(document.organization_id) is true
    )
  );

-- Harden SECURITY DEFINER RPCs against Read-Only Media Buyer writes
create or replace function public.delete_document_metadata(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_document public.documents%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.'
      using errcode = '42501';
  end if;

  select document.*
    into v_document
    from public.documents as document
   where document.id = p_document_id
   for update;

  if not found or public.can_write_org(v_document.organization_id) is not true then
    raise exception 'Document could not be found or you do not have permission to delete it.'
      using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.usage_rights as right_record
     where right_record.organization_id = v_document.organization_id
       and (
         right_record.document_id = p_document_id
         or (
           v_document.file_name is not null
           and right_record.document_name = v_document.file_name
         )
       )
  ) then
    raise exception 'This document is linked to usage rights. Unlink it before deleting.';
  end if;

  if v_document.storage_path is not null
     and exists (
       select 1
         from storage.objects as stored_file
        where stored_file.bucket_id = 'creator-rights-documents'
          and stored_file.name = v_document.storage_path
     ) then
    raise exception 'Remove the stored document file before deleting its metadata.';
  end if;

  delete from public.documents
   where id = p_document_id
     and organization_id = v_document.organization_id;
end;
$function$;

create or replace function public.create_creator_approval_request(
  p_usage_right_id uuid,
  p_expires_in_days integer default 14,
  p_proposed_expiration_date date default null,
  p_renewal_notes text default null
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
  v_current_expiration date;
  v_start_date date;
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
  if length(coalesce(p_renewal_notes, '')) > 2000 then
    raise exception 'Renewal notes must be 2,000 characters or fewer.';
  end if;

  select
    ur.organization_id,
    ur.creator_id,
    cr.full_name,
    cr.email,
    cl.brand_name,
    ca.title,
    ur.expiration_date,
    ur.start_date,
    jsonb_build_object(
      'permissionType', ur.permission_type,
      'platforms', ur.allowed_platforms,
      'usageTypes', ur.usage_types,
      'territory', ur.territory,
      'startDate', ur.start_date,
      'expirationDate', ur.expiration_date,
      'exclusivityTerms', ur.exclusivity_terms,
      'usageRestrictions', ur.usage_restrictions,
      'approvalType', case when p_proposed_expiration_date is null then 'standard' else 'renewal' end,
      'proposedExpirationDate', p_proposed_expiration_date,
      'renewalNotes', nullif(btrim(p_renewal_notes), '')
    )
  into
    v_org_id, v_creator_id, v_creator_name, v_creator_email,
    v_client_name, v_asset_title, v_current_expiration, v_start_date, v_terms
  from public.usage_rights ur
  join public.creators cr
    on cr.id = ur.creator_id and cr.organization_id = ur.organization_id
  join public.clients cl
    on cl.id = ur.client_id and cl.organization_id = ur.organization_id
  join public.content_assets ca
    on ca.id = ur.content_asset_id and ca.organization_id = ur.organization_id
  where ur.id = p_usage_right_id
  limit 1;

  if v_org_id is null or public.can_write_org(v_org_id) is not true then
    raise exception 'Usage right not found or you do not have permission to send approval requests.'
      using errcode = '42501';
  end if;
  if nullif(btrim(v_creator_email), '') is null then
    raise exception 'Add an email address to this creator before requesting approval.';
  end if;
  if p_proposed_expiration_date is not null then
    if p_proposed_expiration_date <= v_current_expiration then
      raise exception 'The proposed renewal date must be later than the current expiration date.';
    end if;
    if p_proposed_expiration_date < v_start_date then
      raise exception 'The proposed renewal date must be on or after the permission start date.';
    end if;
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

notify pgrst, 'reload schema';

commit;
