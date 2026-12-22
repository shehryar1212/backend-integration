create or replace function public.update_usage_right_with_version(
  p_usage_right_id uuid,
  p_organization_id uuid,
  p_patch jsonb
)
returns setof public.usage_rights
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  current_right public.usage_rights%rowtype;
  updated_right public.usage_rights%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to update usage rights.';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'A usage-rights update must be a JSON object.';
  end if;

  if p_patch - array[
    'creator_id',
    'content_asset_id',
    'client_id',
    'permission_type',
    'allowed_platforms',
    'usage_types',
    'territory',
    'start_date',
    'expiration_date',
    'exclusivity_terms',
    'usage_restrictions',
    'document_id',
    'document_name',
    'permission_evidence',
    'internal_notes'
  ] <> '{}'::jsonb then
    raise exception 'The usage-rights update contains unsupported fields.';
  end if;

  select *
    into current_right
    from public.usage_rights
   where id = p_usage_right_id
     and organization_id = p_organization_id
   for update;

  if not found then
    raise exception 'Usage-rights record was not found or access was denied.';
  end if;

  updated_right := jsonb_populate_record(current_right, p_patch);

  if updated_right.start_date is null
     or updated_right.expiration_date is null
     or updated_right.expiration_date < updated_right.start_date then
    raise exception 'Permission expiration must be on or after its start date.';
  end if;

  if updated_right.permission_type is null
     or btrim(updated_right.permission_type) = ''
     or updated_right.client_id is null
     or updated_right.territory is null
     or updated_right.territory not in (
       'United States',
       'United Kingdom',
       'Australia',
       'US & UK',
       'US, UK & Australia',
       'Worldwide'
     )
     or (
       coalesce(btrim(updated_right.permission_evidence), '') = ''
       and updated_right.document_id is null
     ) then
    raise exception 'The usage-rights record is incomplete or invalid.';
  end if;

  if not exists (
    select 1
      from public.creators
     where id = updated_right.creator_id
       and organization_id = p_organization_id
  ) then
    raise exception 'The selected creator is not available in this organization.';
  end if;

  if not exists (
    select 1
      from public.clients
     where id = updated_right.client_id
       and organization_id = p_organization_id
  ) then
    raise exception 'The selected client is not available in this organization.';
  end if;

  if not exists (
    select 1
      from public.content_assets
     where id = updated_right.content_asset_id
       and organization_id = p_organization_id
       and creator_id = updated_right.creator_id
       and (client_id is null or client_id = updated_right.client_id)
  ) then
    raise exception 'The selected content asset and its creator/client do not match.';
  end if;

  if updated_right.document_id is not null and not exists (
    select 1
      from public.documents
     where id = updated_right.document_id
       and organization_id = p_organization_id
  ) then
    raise exception 'The linked document is not available in this organization.';
  end if;

  insert into public.rights_versions (
    organization_id,
    usage_right_id,
    snapshot,
    created_by
  )
  values (
    p_organization_id,
    p_usage_right_id,
    to_jsonb(current_right),
    auth.uid()
  );

  update public.usage_rights
     set creator_id = updated_right.creator_id,
         content_asset_id = updated_right.content_asset_id,
         client_id = updated_right.client_id,
         permission_type = updated_right.permission_type,
         allowed_platforms = updated_right.allowed_platforms,
         usage_types = updated_right.usage_types,
         territory = updated_right.territory,
         start_date = updated_right.start_date,
         expiration_date = updated_right.expiration_date,
         exclusivity_terms = updated_right.exclusivity_terms,
         usage_restrictions = updated_right.usage_restrictions,
         document_id = updated_right.document_id,
         document_name = updated_right.document_name,
         permission_evidence = updated_right.permission_evidence,
         internal_notes = updated_right.internal_notes,
         updated_at = now()
   where id = p_usage_right_id
     and organization_id = p_organization_id
   returning * into updated_right;

  if not found then
    raise exception 'Usage-rights record was not updated or access was denied.';
  end if;

  return next updated_right;
  return;
end;
$$;

revoke all on function public.update_usage_right_with_version(uuid, uuid, jsonb) from public, anon;
grant execute on function public.update_usage_right_with_version(uuid, uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
