begin;

create or replace function public.enforce_campaign_ops_status_transition()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_allowed boolean := false;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  if tg_table_name in ('campaign_tasks','creator_tasks') then
    v_allowed := case old.status
      when 'Pending' then new.status in ('In Progress','Blocked','Cancelled')
      when 'In Progress' then new.status in ('Blocked','Completed','Cancelled')
      when 'Blocked' then new.status in ('In Progress','Cancelled')
      else false end;
    if new.status = 'Blocked' and nullif(btrim(coalesce(new.blocked_reason,'')),'') is null then
      raise exception 'Add a reason before blocking a campaign task.';
    end if;
    if new.status = 'Completed' then new.completed_at := now(); end if;
  elsif tg_table_name = 'campaign_issues' then
    v_allowed := case old.status
      when 'Open' then new.status = 'Investigating'
      when 'Investigating' then new.status in ('Action Required','Resolved')
      when 'Action Required' then new.status in ('Investigating','Resolved')
      when 'Resolved' then new.status = 'Closed'
      else false end;
    if new.status = 'Resolved' then new.resolved_at := now(); end if;
    if new.status = 'Closed' then new.closed_at := now(); end if;
  end if;

  if not v_allowed then
    raise exception 'Invalid campaign workflow transition on %: % -> %', tg_table_name, old.status, new.status
      using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end;
$function$;

commit;
