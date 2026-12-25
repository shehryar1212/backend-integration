create or replace function public.prevent_client_delete_with_portal_history()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1 from public.client_portal_invites
    where organization_id = old.organization_id and client_id = old.id
  ) or exists (
    select 1 from public.client_draft_review_requests
    where organization_id = old.organization_id and client_id = old.id
  ) or exists (
    select 1 from public.client_campaign_approval_requests
    where organization_id = old.organization_id and client_id = old.id
  ) then
    raise exception 'This client has portal or approval history and cannot be deleted. Keep the client record to preserve that history.'
      using errcode = '23503';
  end if;
  return old;
end;
$$;

create or replace function public.prevent_campaign_delete_with_workflow_history()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1 from public.campaign_creator_assignments
    where organization_id = old.organization_id and campaign_id = old.id
  ) or exists (
    select 1 from public.campaign_tasks
    where organization_id = old.organization_id and campaign_id = old.id
  ) or exists (
    select 1 from public.campaign_issues
    where organization_id = old.organization_id and campaign_id = old.id
  ) or exists (
    select 1 from public.campaign_impression_targets
    where organization_id = old.organization_id and campaign_id = old.id
  ) or exists (
    select 1 from public.client_campaign_approval_requests
    where organization_id = old.organization_id and campaign_id = old.id
  ) then
    raise exception 'This campaign has workflow history and cannot be deleted. Complete closeout and archive it instead.'
      using errcode = '23503';
  end if;
  return old;
end;
$$;

create or replace function public.prevent_content_asset_delete_with_history()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1 from public.usage_rights
    where organization_id = old.organization_id and content_asset_id = old.id
  ) or exists (
    select 1 from public.campaign_assets
    where organization_id = old.organization_id and content_asset_id = old.id
  ) or exists (
    select 1 from public.spark_codes
    where organization_id = old.organization_id and content_asset_id = old.id
  ) or exists (
    select 1 from public.creator_deliverables
    where organization_id = old.organization_id and final_content_asset_id = old.id
  ) or exists (
    select 1 from public.creator_final_submissions
    where content_asset_id = old.id
  ) then
    raise exception 'This content asset is linked to rights, campaign or creator workflow history and cannot be deleted.'
      using errcode = '23503';
  end if;
  return old;
end;
$$;

create or replace function public.prevent_usage_right_delete_with_history()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1 from public.rights_versions
    where usage_right_id = old.id
  ) or exists (
    select 1 from public.creator_approval_requests
    where organization_id = old.organization_id and usage_right_id = old.id
  ) or exists (
    select 1 from public.spark_codes
    where organization_id = old.organization_id and usage_right_id = old.id
  ) then
    raise exception 'This usage-rights record has version, creator approval or Spark Code history and cannot be deleted.'
      using errcode = '23503';
  end if;
  return old;
end;
$$;

create or replace function public.prevent_document_delete_with_contract_history()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1 from public.creator_contracts
    where organization_id = old.organization_id and document_id = old.id
  ) then
    raise exception 'This document is attached to a creator contract and cannot be deleted. Unlink or replace the document first.'
      using errcode = '23503';
  end if;
  return old;
end;
$$;

revoke all on function public.prevent_client_delete_with_portal_history() from public, anon, authenticated;
revoke all on function public.prevent_campaign_delete_with_workflow_history() from public, anon, authenticated;
revoke all on function public.prevent_content_asset_delete_with_history() from public, anon, authenticated;
revoke all on function public.prevent_usage_right_delete_with_history() from public, anon, authenticated;
revoke all on function public.prevent_document_delete_with_contract_history() from public, anon, authenticated;

drop trigger if exists clients_prevent_portal_history_delete on public.clients;
create trigger clients_prevent_portal_history_delete
before delete on public.clients
for each row execute function public.prevent_client_delete_with_portal_history();

drop trigger if exists campaigns_prevent_workflow_history_delete on public.campaigns;
create trigger campaigns_prevent_workflow_history_delete
before delete on public.campaigns
for each row execute function public.prevent_campaign_delete_with_workflow_history();

drop trigger if exists content_assets_prevent_history_delete on public.content_assets;
create trigger content_assets_prevent_history_delete
before delete on public.content_assets
for each row execute function public.prevent_content_asset_delete_with_history();

drop trigger if exists usage_rights_prevent_history_delete on public.usage_rights;
create trigger usage_rights_prevent_history_delete
before delete on public.usage_rights
for each row execute function public.prevent_usage_right_delete_with_history();

drop trigger if exists documents_prevent_contract_history_delete on public.documents;
create trigger documents_prevent_contract_history_delete
before delete on public.documents
for each row execute function public.prevent_document_delete_with_contract_history();
