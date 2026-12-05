begin;

-- Replace the original two-argument function with one that can snapshot a proposed renewal date.
drop function if exists public.create_creator_approval_request(uuid, integer);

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

  if v_org_id is null or public.is_org_member(v_org_id) is not true then
    raise exception 'Usage right not found in your workspace.';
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
  v_request public.creator_approval_requests%rowtype;
  v_proposed_expiration date;
  v_updated_count integer;
  v_previous_right public.usage_rights%rowtype;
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

  select *
    into v_request
    from public.creator_approval_requests
   where token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
   for update;

  if not found or v_request.status <> 'pending' or v_request.expires_at <= now() then
    raise exception 'This approval link is invalid, expired, or has already been answered.';
  end if;

  if p_decision = 'approved'
     and v_request.terms_snapshot->>'approvalType' = 'renewal' then
    v_proposed_expiration := nullif(v_request.terms_snapshot->>'proposedExpirationDate', '')::date;
    if v_proposed_expiration is null then
      raise exception 'The proposed renewal date is missing. Contact the agency.';
    end if;

    select *
      into v_previous_right
      from public.usage_rights
     where id = v_request.usage_right_id
       and organization_id = v_request.organization_id
       and expiration_date = (v_request.terms_snapshot->>'expirationDate')::date
     for update;

    if not found then
      raise exception 'The usage right changed after this renewal request was sent. Ask the agency to send an updated request.';
    end if;

    insert into public.rights_versions (
      organization_id, usage_right_id, snapshot, created_by
    ) values (
      v_previous_right.organization_id,
      v_previous_right.id,
      to_jsonb(v_previous_right),
      v_request.created_by
    );

    update public.usage_rights
       set expiration_date = v_proposed_expiration,
           manual_status = 'Active',
           updated_at = now()
     where id = v_request.usage_right_id
       and organization_id = v_request.organization_id;

    get diagnostics v_updated_count = row_count;
    if v_updated_count <> 1 then
      raise exception 'The usage right changed after this renewal request was sent. Ask the agency to send an updated request.';
    end if;
  end if;

  update public.creator_approval_requests
     set status = p_decision,
         response_note = nullif(btrim(p_note), ''),
         responded_at = now()
   where id = v_request.id;

  return jsonb_build_object('status', p_decision, 'responded_at', now());
end;
$function$;

revoke all on function public.create_creator_approval_request(uuid, integer, date, text) from public, anon;
grant execute on function public.create_creator_approval_request(uuid, integer, date, text) to authenticated;

revoke all on function public.respond_to_creator_approval_request(text, text, text) from public;
grant execute on function public.respond_to_creator_approval_request(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
