begin;

create table public.client_campaign_approval_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  client_id uuid not null,
  token_hash text not null unique,
  status text not null default 'pending',
  requested_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  response_note text,
  constraint client_campaign_approval_requests_status_check
    check (status in ('pending','approved','changes_requested','rejected','expired','revoked')),
  constraint client_campaign_approval_requests_expiry_check check (expires_at > created_at),
  constraint client_campaign_approval_requests_campaign_org_fkey
    foreign key (organization_id,campaign_id)
    references public.campaigns(organization_id,id) on delete cascade,
  constraint client_campaign_approval_requests_client_org_fkey
    foreign key (organization_id,client_id)
    references public.clients(organization_id,id) on delete cascade
);

create index client_campaign_approval_requests_org_created_idx
  on public.client_campaign_approval_requests(organization_id,created_at desc);
create unique index client_campaign_approval_requests_one_pending_per_campaign_idx
  on public.client_campaign_approval_requests(organization_id,campaign_id) where status = 'pending';

alter table public.client_campaign_approval_requests enable row level security;
create policy client_campaign_approval_requests_workspace_read
  on public.client_campaign_approval_requests for select to authenticated
  using (public.is_org_member(organization_id) is true);
grant select on public.client_campaign_approval_requests to authenticated;
revoke all on public.client_campaign_approval_requests from public, anon;
revoke insert, update, delete on public.client_campaign_approval_requests from authenticated;

create or replace function public.respond_to_client_campaign_approval_request(
  p_token_hash text,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_request public.client_campaign_approval_requests%rowtype;
  v_next_campaign_status text;
begin
  if p_token_hash is null or length(p_token_hash) <> 64 then
    raise exception 'This campaign approval link is invalid or unavailable.';
  end if;
  if p_decision not in ('approved','changes_requested','rejected') then
    raise exception 'Choose approve, request changes, or reject.';
  end if;
  if length(coalesce(p_note,'')) > 2000 then
    raise exception 'The note must be 2,000 characters or fewer.';
  end if;

  select * into v_request from public.client_campaign_approval_requests
   where token_hash = p_token_hash for update;
  if v_request.id is null or v_request.status <> 'pending' or v_request.expires_at <= now() then
    raise exception 'This campaign approval link is invalid, expired, or already answered.';
  end if;

  v_next_campaign_status := case p_decision
    when 'approved' then 'Ready to Launch'
    when 'changes_requested' then 'Planning'
    else 'Cancelled' end;

  update public.client_campaign_approval_requests
     set status = p_decision, responded_at = now(),
         response_note = nullif(btrim(p_note),'')
   where id = v_request.id;

  update public.campaigns set status = v_next_campaign_status
   where organization_id = v_request.organization_id
     and id = v_request.campaign_id
     and status = 'Awaiting Approval';
  if not found then
    raise exception 'This campaign is no longer awaiting client approval.';
  end if;

  return jsonb_build_object('status',p_decision,'campaign_status',v_next_campaign_status,'responded_at',now());
end;
$function$;

revoke all on function public.respond_to_client_campaign_approval_request(text,text,text) from public, anon, authenticated;
grant execute on function public.respond_to_client_campaign_approval_request(text,text,text) to service_role;


create or replace function public.enforce_campaign_lifecycle_transition()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_allowed boolean := false;
begin
  if new.status is not distinct from old.status then return new; end if;

  if old.status = 'Awaiting Approval' and new.status in ('Ready to Launch','Planning') then
    if not exists (
      select 1 from public.client_campaign_approval_requests request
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
    when 'Ready to Launch' then new.status in ('Scheduled','Live','Paused','Cancelled')
    when 'Scheduled' then new.status in ('Live','Paused','Completed','Cancelled')
    when 'Live' then new.status in ('Paused','Completed','Cancelled')
    when 'Paused' then new.status in ('Ready to Launch','Live','Completed','Cancelled')
    when 'Completed' then new.status in ('Archived')
    when 'Cancelled' then new.status in ('Archived')
    else false end;

  if not v_allowed then
    raise exception 'Invalid campaign lifecycle transition: % -> %', old.status, new.status
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

create trigger campaigns_lifecycle_transition
before update of status on public.campaigns
for each row execute function public.enforce_campaign_lifecycle_transition();

notify pgrst, 'reload schema';
commit;
