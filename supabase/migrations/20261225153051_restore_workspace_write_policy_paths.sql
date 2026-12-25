-- Restore permissive workspace access policies. The separate RESTRICTIVE
-- RBAC guards remain in force and narrow writes to the correct workspace role.

drop policy if exists "campaign_assets_workspace_read" on public.campaign_assets;
create policy "Organization members can access campaign assets"
on public.campaign_assets for all to authenticated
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
)
with check (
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

drop policy if exists "campaigns_workspace_read" on public.campaigns;
create policy "Organization members can access campaigns"
on public.campaigns for all to authenticated
using (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.clients client_row
    where client_row.id = campaigns.client_id
      and client_row.organization_id = campaigns.organization_id
  )
)
with check (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.clients client_row
    where client_row.id = campaigns.client_id
      and client_row.organization_id = campaigns.organization_id
  )
);

drop policy if exists "clients_workspace_read" on public.clients;
create policy "Organization members can access clients"
on public.clients for all to authenticated
using (public.is_org_member(organization_id))
with check (public.is_org_member(organization_id));

drop policy if exists "content_assets_workspace_read" on public.content_assets;
create policy "Organization members can access content"
on public.content_assets for all to authenticated
using (public.is_org_member(organization_id))
with check (public.is_org_member(organization_id));

drop policy if exists "creator_clients_workspace_read" on public.creator_clients;
create policy "Organization members can access creator clients"
on public.creator_clients for all to authenticated
using (public.is_org_member(organization_id))
with check (public.is_org_member(organization_id));

drop policy if exists "creators_workspace_read" on public.creators;
create policy "Organization members can access creators"
on public.creators for all to authenticated
using (public.is_org_member(organization_id))
with check (public.is_org_member(organization_id));

drop policy if exists "documents_workspace_read" on public.documents;
create policy "documents_authenticated_workspace_integrity"
on public.documents for all to authenticated
using (public.is_org_member(organization_id))
with check (
  public.is_org_member(organization_id)
  and (
    client_id is null
    or exists (
      select 1 from public.clients client
      where client.id = documents.client_id
        and client.organization_id = documents.organization_id
    )
  )
  and (
    creator_id is null
    or exists (
      select 1 from public.creators creator
      where creator.id = documents.creator_id
        and creator.organization_id = documents.organization_id
    )
  )
  and (
    storage_path is null
    or storage_path like (organization_id::text || '/' || id::text || '/%')
  )
);

drop policy if exists "spark_codes_workspace_read" on public.spark_codes;
create policy "spark_codes_workspace_access"
on public.spark_codes for all to authenticated
using (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.usage_rights right_row
    where right_row.id = spark_codes.usage_right_id
      and right_row.organization_id = spark_codes.organization_id
      and right_row.content_asset_id = spark_codes.content_asset_id
  )
)
with check (
  public.is_org_member(organization_id)
  and exists (
    select 1 from public.usage_rights right_row
    where right_row.id = spark_codes.usage_right_id
      and right_row.organization_id = spark_codes.organization_id
      and right_row.content_asset_id = spark_codes.content_asset_id
  )
);

drop policy if exists "usage_rights_workspace_read" on public.usage_rights;
create policy "Organization members can access usage rights"
on public.usage_rights for all to authenticated
using (public.is_org_member(organization_id))
with check (public.is_org_member(organization_id));

drop policy if exists "workspace_settings_workspace_read" on public.workspace_settings;
create policy "Organization members can access settings"
on public.workspace_settings for all to authenticated
using (public.is_org_member(organization_id))
with check (public.is_org_member(organization_id));
