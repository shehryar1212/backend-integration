create or replace function public.prevent_creator_delete_with_workflow_history()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if exists (
    select 1
      from public.campaign_creator_assignments a
     where a.organization_id = old.organization_id
       and a.creator_id = old.id
  ) then
    raise exception 'This creator has campaign workflow history and cannot be deleted. Keep the creator profile to preserve assignments, contracts, and deliverable records.'
      using errcode = '23503';
  end if;
  return old;
end;
$$;

revoke all on function public.prevent_creator_delete_with_workflow_history() from public, anon, authenticated;

drop trigger if exists creators_prevent_workflow_history_delete on public.creators;
create trigger creators_prevent_workflow_history_delete
before delete on public.creators
for each row execute function public.prevent_creator_delete_with_workflow_history();
