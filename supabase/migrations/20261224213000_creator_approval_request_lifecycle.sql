create or replace function public.revoke_creator_approval_request(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_org_id uuid;
  v_status text;
  v_expires_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to revoke an approval request.';
  end if;

  select organization_id, status, expires_at
    into v_org_id, v_status, v_expires_at
  from public.creator_approval_requests
  where id = p_request_id
  for update;

  if v_org_id is null or public.can_write_org(v_org_id) is not true then
    raise exception 'Approval request not found or you do not have permission.'
      using errcode = '42501';
  end if;

  if v_status <> 'pending' or v_expires_at <= now() then
    raise exception 'Only an active pending approval request can be revoked.';
  end if;

  update public.creator_approval_requests
  set status = 'revoked', responded_at = now()
  where id = p_request_id and status = 'pending' and expires_at > now();

  if not found then
    raise exception 'Approval request is no longer pending.';
  end if;

  return jsonb_build_object('request_id', p_request_id, 'status', 'revoked');
end;
$$;

create or replace function public.reissue_creator_approval_request(
  p_request_id uuid,
  p_expires_in_days integer default 14
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id uuid := auth.uid();
  v_old public.creator_approval_requests%rowtype;
  v_token text;
  v_new_request_id uuid;
  v_expires_at timestamptz;
begin
  if v_user_id is null then
    raise exception 'You must be signed in to reissue an approval request.';
  end if;
  if p_expires_in_days is null or p_expires_in_days < 1 or p_expires_in_days > 30 then
    raise exception 'Approval link expiry must be between 1 and 30 days.';
  end if;

  select * into v_old
  from public.creator_approval_requests
  where id = p_request_id
  for update;

  if v_old.id is null or public.can_write_org(v_old.organization_id) is not true then
    raise exception 'Approval request not found or you do not have permission.'
      using errcode = '42501';
  end if;

  if v_old.status = 'pending' and v_old.expires_at <= now() then
    update public.creator_approval_requests
    set status = 'expired'
    where id = p_request_id and status = 'pending';
    v_old.status := 'expired';
  end if;

  if v_old.status <> 'expired' then
    raise exception 'Only an expired approval request can be reissued.';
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
    v_old.organization_id, v_old.usage_right_id, v_old.creator_id,
    v_old.creator_name, v_old.creator_email, v_old.client_name,
    v_old.asset_title, v_old.terms_snapshot,
    encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex'),
    v_expires_at, v_user_id
  )
  returning id into v_new_request_id;

  return jsonb_build_object(
    'request_id', v_new_request_id,
    'token', v_token,
    'expires_at', v_expires_at
  );
end;
$$;

revoke all on function public.revoke_creator_approval_request(uuid) from public, anon;
revoke all on function public.reissue_creator_approval_request(uuid, integer) from public, anon;
grant execute on function public.revoke_creator_approval_request(uuid) to authenticated;
grant execute on function public.reissue_creator_approval_request(uuid, integer) to authenticated;

revoke insert, update, delete, truncate on table public.creator_approval_requests from authenticated;
