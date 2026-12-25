-- Replace legacy all-member write policies with read-only workspace policies.
drop policy if exists "Organization members can access campaign assets" on public.campaign_assets;
create policy "campaign_assets_workspace_read"
on public.campaign_assets for select to authenticated
using (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.campaigns campaign_row
    where campaign_row.id = campaign_assets.campaign_id
      and campaign_row.organization_id = campaign_assets.organization_id
  )
  and exists (
    select 1 from public.content_assets asset_row
    where asset_row.id = campaign_assets.content_asset_id
      and asset_row.organization_id = campaign_assets.organization_id
  )
);

drop policy if exists "Organization members can access campaigns" on public.campaigns;
create policy "campaigns_workspace_read"
on public.campaigns for select to authenticated
using (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.clients client_row
    where client_row.id = campaigns.client_id
      and client_row.organization_id = campaigns.organization_id
  )
);

drop policy if exists "Organization members can access clients" on public.clients;
create policy "clients_workspace_read"
on public.clients for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists "Organization members can access content" on public.content_assets;
create policy "content_assets_workspace_read"
on public.content_assets for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists "Organization members can access creator clients" on public.creator_clients;
create policy "creator_clients_workspace_read"
on public.creator_clients for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists "Organization members can access creators" on public.creators;
create policy "creators_workspace_read"
on public.creators for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists "Organization members can access documents" on public.documents;
drop policy if exists "documents_authenticated_workspace_access" on public.documents;
drop policy if exists "documents_authenticated_workspace_integrity" on public.documents;
create policy "documents_workspace_read"
on public.documents for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists "Organization members can access rights versions" on public.rights_versions;
create policy "rights_versions_workspace_read"
on public.rights_versions for select to authenticated
using (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.usage_rights right_row
    where right_row.id = rights_versions.usage_right_id
      and right_row.organization_id = rights_versions.organization_id
  )
);

drop policy if exists "spark_codes_workspace_access" on public.spark_codes;
create policy "spark_codes_workspace_read"
on public.spark_codes for select to authenticated
using (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.usage_rights right_row
    where right_row.id = spark_codes.usage_right_id
      and right_row.organization_id = spark_codes.organization_id
      and right_row.content_asset_id = spark_codes.content_asset_id
  )
);

drop policy if exists "Organization members can access usage rights" on public.usage_rights;
create policy "usage_rights_workspace_read"
on public.usage_rights for select to authenticated
using (public.is_org_member(organization_id));

drop policy if exists "Organization members can access settings" on public.workspace_settings;
create policy "workspace_settings_workspace_read"
on public.workspace_settings for select to authenticated
using (public.is_org_member(organization_id));

-- Usage-right edits must pass through the version-creating RPC.
drop policy if exists "usage_rights_rbac_update_guard" on public.usage_rights;
revoke update on table public.usage_rights from authenticated;

-- Rights snapshots are append-only and can only be created by the versioned RPC.
drop policy if exists "rights_versions_rbac_insert_guard" on public.rights_versions;
drop policy if exists "rights_versions_rbac_update_guard" on public.rights_versions;
drop policy if exists "rights_versions_rbac_delete_guard" on public.rights_versions;
revoke insert, update, delete on table public.rights_versions from authenticated;

create or replace function public.prevent_rights_version_mutation()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  raise exception 'Usage-rights version history is immutable.'
    using errcode = '23503';
end;
$$;

revoke execute on function public.prevent_rights_version_mutation()
  from public, anon, authenticated, service_role;

drop trigger if exists rights_versions_prevent_mutation on public.rights_versions;
create trigger rights_versions_prevent_mutation
before update or delete on public.rights_versions
for each row
execute function public.prevent_rights_version_mutation();

-- SECURITY DEFINER is required now that authenticated users cannot update
-- usage_rights or insert rights_versions directly. Workspace role checks stay
-- explicit inside the function before it writes either table.
create or replace function public.update_usage_right_with_version(
  p_usage_right_id uuid,
  p_organization_id uuid,
  p_patch jsonb
)
returns setof public.usage_rights
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  current_right public.usage_rights%rowtype;
  updated_right public.usage_rights%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required to update usage rights.';
  end if;

  if not public.can_write_org(p_organization_id) then
    raise exception 'You do not have permission to update usage rights in this workspace.'
      using errcode = '42501';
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
$function$;

revoke all on function public.update_usage_right_with_version(uuid, uuid, jsonb) from public, anon;
grant execute on function public.update_usage_right_with_version(uuid, uuid, jsonb) to authenticated, service_role;
