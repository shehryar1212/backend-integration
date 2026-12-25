create or replace function public.enforce_campaign_lifecycle_transition()
returns trigger
language plpgsql
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_allowed boolean := false;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'Live' then
    raise exception 'Live status is derived from campaign dates and rights clearance; it cannot be set directly.'
      using errcode = '23514';
  end if;

  if new.status = 'Archived' then
    if exists (
      select 1
      from public.campaign_tasks task
      where task.organization_id = old.organization_id
        and task.campaign_id = old.id
        and task.status not in ('Completed','Cancelled')
    ) then
      raise exception 'Campaign cannot be archived while tasks remain incomplete.'
        using errcode = '23514';
    end if;

    if exists (
      select 1
      from public.campaign_issues issue
      where issue.organization_id = old.organization_id
        and issue.campaign_id = old.id
        and issue.status not in ('Resolved','Closed')
    ) then
      raise exception 'Campaign cannot be archived while issues remain unresolved.'
        using errcode = '23514';
    end if;
  end if;

  if old.status = 'Awaiting Approval' and new.status in ('Ready to Launch','Planning') then
    if not exists (
      select 1
      from public.client_campaign_approval_requests request
      where request.organization_id = old.organization_id
        and request.campaign_id = old.id
        and request.status = case new.status
          when 'Ready to Launch' then 'approved'
          when 'Planning' then 'changes_requested'
        end
    ) then
      raise exception 'Campaign launch readiness must come from a client approval decision.';
    end if;
  end if;

  v_allowed := case old.status
    when 'Draft' then new.status in ('Planning','Cancelled')
    when 'Planning' then new.status in ('Awaiting Approval','Cancelled')
    when 'Awaiting Approval' then new.status in ('Ready to Launch','Planning','Cancelled')
    when 'Ready to Launch' then
      new.status in ('Scheduled','Paused','Cancelled')
      or (new.status = 'Completed' and old.end_date < current_date)
    when 'Scheduled' then
      new.status in ('Paused','Cancelled')
      or (new.status = 'Completed' and old.end_date < current_date)
    when 'Live' then new.status in ('Paused','Completed','Cancelled')
    when 'Paused' then new.status in ('Ready to Launch','Completed','Cancelled')
    when 'Completed' then new.status in ('Archived')
    when 'Cancelled' then new.status in ('Archived')
    else false
  end;

  if not v_allowed then
    raise exception 'Invalid campaign lifecycle transition: % -> %', old.status, new.status
      using errcode = '23514';
  end if;

  return new;
end;
$function$;
