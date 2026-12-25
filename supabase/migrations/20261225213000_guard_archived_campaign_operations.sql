create or replace function public.guard_campaign_operations_after_closeout()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_campaign_status text;
begin
  select campaign.status
    into v_campaign_status
  from public.campaigns campaign
  where campaign.organization_id = new.organization_id
    and campaign.id = new.campaign_id;

  if not found then
    raise exception 'Campaign not found for this operations record.'
      using errcode = '23503';
  end if;

  if tg_table_name in ('campaign_tasks', 'campaign_issues') then
    if tg_op = 'INSERT' and v_campaign_status in ('Completed', 'Cancelled', 'Archived') then
      raise exception 'New tasks and issues cannot be added after campaign completion or cancellation.'
        using errcode = '23514';
    end if;

    if tg_op = 'UPDATE' and v_campaign_status = 'Archived' then
      raise exception 'Archived campaign operations are locked and cannot be changed.'
        using errcode = '23514';
    end if;
  elsif tg_table_name = 'campaign_impression_targets' then
    if v_campaign_status = 'Archived' then
      raise exception 'Archived campaign metrics are locked and cannot be changed.'
        using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

revoke execute on function public.guard_campaign_operations_after_closeout()
  from public, anon, authenticated, service_role;

drop trigger if exists campaign_tasks_closeout_guard on public.campaign_tasks;
create trigger campaign_tasks_closeout_guard
before insert or update on public.campaign_tasks
for each row
execute function public.guard_campaign_operations_after_closeout();

drop trigger if exists campaign_issues_closeout_guard on public.campaign_issues;
create trigger campaign_issues_closeout_guard
before insert or update on public.campaign_issues
for each row
execute function public.guard_campaign_operations_after_closeout();

drop trigger if exists campaign_impression_targets_closeout_guard on public.campaign_impression_targets;
create trigger campaign_impression_targets_closeout_guard
before insert or update on public.campaign_impression_targets
for each row
execute function public.guard_campaign_operations_after_closeout();
