begin;

create table public.campaign_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  title text not null,
  description text,
  due_at date,
  assignee_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'Pending',
  blocked_reason text,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint campaign_tasks_title_check check (length(btrim(title)) > 0),
  constraint campaign_tasks_status_check check (status in ('Pending','In Progress','Blocked','Completed','Cancelled')),
  constraint campaign_tasks_campaign_org_fkey foreign key (organization_id,campaign_id)
    references public.campaigns(organization_id,id) on delete cascade,
  constraint campaign_tasks_org_id_key unique (organization_id,id)
);

create table public.campaign_issues (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  title text not null,
  description text,
  severity text not null default 'Medium',
  status text not null default 'Open',
  opened_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  closed_at timestamptz,
  constraint campaign_issues_title_check check (length(btrim(title)) > 0),
  constraint campaign_issues_severity_check check (severity in ('Low','Medium','High','Critical')),
  constraint campaign_issues_status_check check (status in ('Open','Investigating','Action Required','Resolved','Closed')),
  constraint campaign_issues_campaign_org_fkey foreign key (organization_id,campaign_id)
    references public.campaigns(organization_id,id) on delete cascade,
  constraint campaign_issues_org_id_key unique (organization_id,id)
);

create index campaign_tasks_org_campaign_status_idx
  on public.campaign_tasks(organization_id,campaign_id,status,due_at);
create index campaign_issues_org_campaign_status_idx
  on public.campaign_issues(organization_id,campaign_id,status,created_at desc);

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
      when 'Open' then new.status in ('Investigating','Action Required','Closed')
      when 'Investigating' then new.status in ('Action Required','Resolved','Closed')
      when 'Action Required' then new.status in ('Investigating','Resolved','Closed')
      when 'Resolved' then new.status in ('Closed')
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

create trigger campaign_tasks_status_transition
before update of status on public.campaign_tasks
for each row execute function public.enforce_campaign_ops_status_transition();

create trigger campaign_issues_status_transition
before update of status on public.campaign_issues
for each row execute function public.enforce_campaign_ops_status_transition();

alter table public.campaign_tasks enable row level security;
alter table public.campaign_issues enable row level security;

create policy campaign_tasks_workspace_read
  on public.campaign_tasks for select to authenticated
  using (public.is_org_member(organization_id) is true);
create policy campaign_tasks_workspace_insert
  on public.campaign_tasks for insert to authenticated
  with check (public.can_write_org(organization_id) is true and status = 'Pending');
create policy campaign_tasks_workspace_update
  on public.campaign_tasks for update to authenticated
  using (public.can_write_org(organization_id) is true)
  with check (public.can_write_org(organization_id) is true);

create policy campaign_issues_workspace_read
  on public.campaign_issues for select to authenticated
  using (public.is_org_member(organization_id) is true);
create policy campaign_issues_workspace_insert
  on public.campaign_issues for insert to authenticated
  with check (public.can_write_org(organization_id) is true and status = 'Open');
create policy campaign_issues_workspace_update
  on public.campaign_issues for update to authenticated
  using (public.can_write_org(organization_id) is true)
  with check (public.can_write_org(organization_id) is true);

grant select, insert, update on public.campaign_tasks, public.campaign_issues to authenticated;
revoke all on public.campaign_tasks, public.campaign_issues from public, anon;


create table public.creator_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  assignment_id uuid not null,
  title text not null,
  description text,
  due_at date,
  status text not null default 'Pending',
  blocked_reason text,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint creator_tasks_title_check check (length(btrim(title)) > 0),
  constraint creator_tasks_status_check check (status in ('Pending','In Progress','Blocked','Completed','Cancelled')),
  constraint creator_tasks_assignment_org_fkey foreign key (organization_id,assignment_id)
    references public.campaign_creator_assignments(organization_id,id) on delete cascade,
  constraint creator_tasks_org_id_key unique (organization_id,id)
);

create index creator_tasks_org_assignment_status_idx
  on public.creator_tasks(organization_id,assignment_id,status,due_at);

alter table public.creator_tasks enable row level security;
create policy creator_tasks_workspace_read
  on public.creator_tasks for select to authenticated
  using (public.is_org_member(organization_id) is true);
create policy creator_tasks_workspace_insert
  on public.creator_tasks for insert to authenticated
  with check (public.can_write_org(organization_id) is true and status = 'Pending');
create policy creator_tasks_workspace_update
  on public.creator_tasks for update to authenticated
  using (public.can_write_org(organization_id) is true)
  with check (public.can_write_org(organization_id) is true);

create trigger creator_tasks_status_transition
before update of status on public.creator_tasks
for each row execute function public.enforce_campaign_ops_status_transition();

grant select, insert, update on public.creator_tasks to authenticated;
revoke all on public.creator_tasks from public, anon;

notify pgrst, 'reload schema';
commit;
