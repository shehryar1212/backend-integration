begin;

-- Workflow records are separate from profile records. Statuses start at the
-- first state and can only move along the allowed lifecycle edges.
alter table public.creators
  add constraint creators_organization_id_id_key unique (organization_id, id);

create table public.campaign_creator_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  creator_id uuid not null,
  status text not null default 'Draft',
  invited_at timestamptz,
  responded_at timestamptz,
  completed_at timestamptz,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaign_creator_assignments_status_check check (
    status in ('Draft','Invited','Pending Response','Accepted','Declined','Withdrawn','Cancelled','Completed')
  ),
  constraint campaign_creator_assignments_campaign_org_fkey
    foreign key (organization_id, campaign_id)
    references public.campaigns(organization_id, id) on delete cascade,
  constraint campaign_creator_assignments_creator_org_fkey
    foreign key (organization_id, creator_id)
    references public.creators(organization_id, id) on delete cascade,
  constraint campaign_creator_assignments_unique unique (organization_id, campaign_id, creator_id),
  constraint campaign_creator_assignments_org_id_key unique (organization_id, id)
);

create table public.creator_contracts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  assignment_id uuid not null,
  status text not null default 'Draft',
  document_id uuid,
  terms_snapshot jsonb not null default '{}'::jsonb,
  sent_at timestamptz,
  viewed_at timestamptz,
  signed_at timestamptz,
  signed_by_name text,
  expires_at timestamptz,
  response_note text,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint creator_contracts_status_check check (
    status in ('Draft','Sent','Viewed','Pending Signature','Signed','Rejected','Expired','Superseded','Cancelled')
  ),
  constraint creator_contracts_assignment_org_fkey
    foreign key (organization_id, assignment_id)
    references public.campaign_creator_assignments(organization_id, id) on delete cascade,
  constraint creator_contracts_document_fkey
    foreign key (document_id) references public.documents(id) on delete set null,
  constraint creator_contracts_org_id_key unique (organization_id, id)
);

create table public.creator_deliverables (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  assignment_id uuid not null,
  title text not null,
  due_at timestamptz,
  status text not null default 'Not Started',
  final_content_asset_id uuid,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint creator_deliverables_title_check check (length(btrim(title)) > 0),
  constraint creator_deliverables_status_check check (
    status in ('Not Started','In Progress','Draft Submitted','Under Review','Changes Requested','Awaiting Client Review','Approved','Rejected','Final Submitted','Completed')
  ),
  constraint creator_deliverables_assignment_org_fkey
    foreign key (organization_id, assignment_id)
    references public.campaign_creator_assignments(organization_id, id) on delete cascade,
  constraint creator_deliverables_final_asset_org_fkey
    foreign key (organization_id, final_content_asset_id)
    references public.content_assets(organization_id, id),
  constraint creator_deliverables_org_id_key unique (organization_id, id)
);

-- A draft is a URL/reference only. This does not add raw-footage or edited-video uploads.
-- Each resubmission creates a new immutable version with its own review history.
create table public.creator_draft_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  deliverable_id uuid not null,
  version_number integer not null,
  draft_url text not null,
  creator_note text,
  submitted_at timestamptz not null default now(),
  submitted_by uuid,
  constraint creator_draft_versions_version_check check (version_number > 0),
  constraint creator_draft_versions_url_check check (draft_url ~* '^https?://'),
  constraint creator_draft_versions_deliverable_org_fkey
    foreign key (organization_id, deliverable_id)
    references public.creator_deliverables(organization_id, id) on delete cascade,
  constraint creator_draft_versions_unique unique (organization_id, deliverable_id, version_number),
  constraint creator_draft_versions_org_id_key unique (organization_id, id)
);

create table public.draft_review_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  draft_version_id uuid not null,
  review_stage text not null,
  decision text not null,
  reviewer_id uuid,
  reviewer_label text,
  note text,
  decided_at timestamptz not null default now(),
  constraint draft_review_decisions_stage_check check (review_stage in ('Agency','Client')),
  constraint draft_review_decisions_decision_check check (
    decision in ('Approved for Client Review','Changes Requested','Rejected','Approved')
  ),
  constraint draft_review_decisions_draft_version_org_fkey
    foreign key (organization_id, draft_version_id)
    references public.creator_draft_versions(organization_id, id) on delete cascade,
  constraint draft_review_decisions_org_id_key unique (organization_id, id),
  constraint draft_review_decisions_one_per_stage unique (organization_id, draft_version_id, review_stage)
);

create index campaign_creator_assignments_org_campaign_idx
  on public.campaign_creator_assignments(organization_id, campaign_id, status);
create index creator_contracts_org_assignment_idx
  on public.creator_contracts(organization_id, assignment_id, status);
create index creator_deliverables_org_assignment_idx
  on public.creator_deliverables(organization_id, assignment_id, status);
create index creator_draft_versions_deliverable_idx
  on public.creator_draft_versions(organization_id, deliverable_id, version_number desc);
create index draft_review_decisions_version_idx
  on public.draft_review_decisions(organization_id, draft_version_id, decided_at);

create or replace function public.enforce_workflow_status_transition()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_allowed boolean := false;
begin
  if tg_table_name = 'creator_deliverables'
     and old.final_content_asset_id is null
     and new.final_content_asset_id is not null
     and old.status = 'Approved' then
    new.status := 'Final Submitted';
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if tg_table_name = 'campaign_creator_assignments' then
    v_allowed := case old.status
      when 'Draft' then new.status in ('Invited','Cancelled')
      when 'Invited' then new.status in ('Pending Response','Withdrawn','Cancelled')
      when 'Pending Response' then new.status in ('Accepted','Declined','Withdrawn','Cancelled')
      when 'Accepted' then new.status in ('Completed','Withdrawn','Cancelled')
      when 'Declined' then new.status in ('Invited','Cancelled')
      when 'Withdrawn' then new.status in ('Invited','Cancelled')
      else false end;
  elsif tg_table_name = 'creator_contracts' then
    v_allowed := case old.status
      when 'Draft' then new.status in ('Sent','Cancelled')
      when 'Sent' then new.status in ('Viewed','Pending Signature','Signed','Rejected','Expired','Cancelled','Superseded')
      when 'Viewed' then new.status in ('Pending Signature','Signed','Rejected','Expired','Cancelled','Superseded')
      when 'Pending Signature' then new.status in ('Signed','Rejected','Expired','Cancelled','Superseded')
      else false end;
  elsif tg_table_name = 'creator_deliverables' then
    v_allowed := case old.status
      when 'Not Started' then new.status in ('In Progress')
      when 'In Progress' then new.status in ('Draft Submitted')
      when 'Draft Submitted' then new.status in ('Under Review')
      when 'Under Review' then new.status in ('Awaiting Client Review','Changes Requested','Rejected')
      when 'Awaiting Client Review' then new.status in ('Approved','Changes Requested','Rejected')
      when 'Changes Requested' then new.status in ('In Progress','Draft Submitted')
      when 'Rejected' then new.status in ('In Progress')
      when 'Approved' then new.status in ('Final Submitted','Changes Requested','Rejected')
      when 'Final Submitted' then new.status in ('Completed')
      else false end;
  end if;

  if not v_allowed then
    raise exception 'Invalid workflow transition on %: % -> %', tg_table_name, old.status, new.status
      using errcode = '23514';
  end if;

  if tg_table_name = 'creator_deliverables' then
    if new.status in ('Awaiting Client Review','Approved','Changes Requested','Rejected') then
      if not exists (
        select 1
          from public.creator_draft_versions dv
          join public.draft_review_decisions rd
            on rd.organization_id = dv.organization_id
           and rd.draft_version_id = dv.id
         where dv.organization_id = new.organization_id
           and dv.deliverable_id = new.id
           and dv.id = (
             select latest.id from public.creator_draft_versions latest
              where latest.organization_id = new.organization_id
                and latest.deliverable_id = new.id
              order by latest.version_number desc limit 1
           )
           and (
             (new.status = 'Awaiting Client Review' and rd.review_stage = 'Agency' and rd.decision = 'Approved for Client Review')
             or (new.status = 'Approved' and rd.review_stage = 'Client' and rd.decision = 'Approved')
             or (new.status = 'Changes Requested' and rd.decision = 'Changes Requested')
             or (new.status = 'Rejected' and rd.decision = 'Rejected')
           )
      ) then
        raise exception 'This deliverable status must come from a review decision for its latest draft version.';
      end if;
    end if;

    if new.status = 'Final Submitted' and new.final_content_asset_id is null then
      raise exception 'Link the approved final content asset before marking this deliverable as final submitted.';
    end if;
    if new.status = 'Completed' and (old.status <> 'Final Submitted' or new.final_content_asset_id is null) then
      raise exception 'A deliverable can only be completed after final content has been submitted.';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$function$;

create trigger campaign_creator_assignment_transition
before update of status on public.campaign_creator_assignments
for each row execute function public.enforce_workflow_status_transition();

create trigger creator_contract_transition
before update of status on public.creator_contracts
for each row execute function public.enforce_workflow_status_transition();

create trigger creator_deliverable_transition
before update of status, final_content_asset_id on public.creator_deliverables
for each row execute function public.enforce_workflow_status_transition();

create or replace function public.prevent_immutable_workflow_record_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
begin
  raise exception 'Workflow version and review history records are immutable.'
    using errcode = '55000';
end;
$function$;

create trigger creator_draft_versions_immutable
before update or delete on public.creator_draft_versions
for each row execute function public.prevent_immutable_workflow_record_mutation();

create trigger draft_review_decisions_immutable
before update or delete on public.draft_review_decisions
for each row execute function public.prevent_immutable_workflow_record_mutation();

-- Submission and review records are the events that advance deliverable status.
-- The client never supplies a status value for these transitions.
create or replace function public.sync_deliverable_after_draft_submission()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_status text;
begin
  select status into v_status
    from public.creator_deliverables
   where organization_id = new.organization_id and id = new.deliverable_id
   for update;

  if v_status = 'Rejected' then
    update public.creator_deliverables
       set status = 'In Progress'
     where organization_id = new.organization_id and id = new.deliverable_id;
    v_status := 'In Progress';
  end if;

  if v_status not in ('In Progress','Changes Requested') then
    raise exception 'A draft can only be submitted while work is in progress or changes are requested.';
  end if;

  update public.creator_deliverables
     set status = 'Draft Submitted'
   where organization_id = new.organization_id and id = new.deliverable_id;
  return new;
end;
$function$;

create trigger creator_draft_submission_advances_deliverable
after insert on public.creator_draft_versions
for each row execute function public.sync_deliverable_after_draft_submission();

create or replace function public.sync_deliverable_after_draft_review()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_deliverable_id uuid;
  v_status text;
  v_latest_version_id uuid;
  v_next_status text;
begin
  select dv.deliverable_id into v_deliverable_id
    from public.creator_draft_versions dv
   where dv.organization_id = new.organization_id and dv.id = new.draft_version_id;

  if v_deliverable_id is null then
    raise exception 'Draft version not found.';
  end if;

  select dv.id into v_latest_version_id
    from public.creator_draft_versions dv
   where dv.organization_id = new.organization_id
     and dv.deliverable_id = v_deliverable_id
   order by dv.version_number desc
   limit 1;

  if v_latest_version_id <> new.draft_version_id then
    raise exception 'Only the latest draft version can be reviewed.';
  end if;

  select status into v_status
    from public.creator_deliverables
   where organization_id = new.organization_id and id = v_deliverable_id
   for update;

  if new.review_stage = 'Agency' then
    if v_status <> 'Under Review' then
      raise exception 'Start agency review before recording a decision.';
    end if;
    v_next_status := case new.decision
      when 'Approved for Client Review' then 'Awaiting Client Review'
      when 'Changes Requested' then 'Changes Requested'
      when 'Rejected' then 'Rejected'
      else null end;
  else
    if v_status <> 'Awaiting Client Review' then
      raise exception 'Client review requires agency approval of this exact draft version.';
    end if;
    if not exists (
      select 1 from public.draft_review_decisions prior
       where prior.organization_id = new.organization_id
         and prior.draft_version_id = new.draft_version_id
         and prior.review_stage = 'Agency'
         and prior.decision = 'Approved for Client Review'
    ) then
      raise exception 'Agency approval is required before client review.';
    end if;
    v_next_status := case new.decision
      when 'Approved' then 'Approved'
      when 'Changes Requested' then 'Changes Requested'
      when 'Rejected' then 'Rejected'
      else null end;
  end if;

  if v_next_status is null then
    raise exception 'Invalid review decision for this stage.';
  end if;

  update public.creator_deliverables
     set status = v_next_status
   where organization_id = new.organization_id and id = v_deliverable_id;
  return new;
end;
$function$;

create trigger draft_review_decision_advances_deliverable
after insert on public.draft_review_decisions
for each row execute function public.sync_deliverable_after_draft_review();


-- Workspace members may read workflow records. Writes are limited to users
-- with workspace write permission. Database triggers enforce valid transitions.
do $policies$
declare
  t text;
begin
  foreach t in array array[
    'campaign_creator_assignments',
    'creator_contracts',
    'creator_deliverables',
    'creator_draft_versions',
    'draft_review_decisions'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.is_org_member(organization_id) is true)',
      t || '_workspace_read', t
    );
  end loop;
end;
$policies$;

create policy campaign_creator_assignments_workspace_insert
  on public.campaign_creator_assignments for insert to authenticated
  with check (public.can_write_org(organization_id) is true and status = 'Draft');
create policy creator_contracts_workspace_insert
  on public.creator_contracts for insert to authenticated
  with check (public.can_write_org(organization_id) is true and status = 'Draft');
create policy creator_deliverables_workspace_insert
  on public.creator_deliverables for insert to authenticated
  with check (public.can_write_org(organization_id) is true and status = 'Not Started');
create policy creator_deliverables_workspace_update
  on public.creator_deliverables for update to authenticated
  using (public.can_write_org(organization_id) is true)
  with check (public.can_write_org(organization_id) is true);

create policy creator_draft_versions_workspace_insert
  on public.creator_draft_versions for insert to authenticated
  with check (
    public.can_write_org(organization_id) is true
    and submitted_by = auth.uid()
  );

create policy draft_review_decisions_workspace_insert
  on public.draft_review_decisions for insert to authenticated
  with check (
    public.can_write_org(organization_id) is true
    and review_stage = 'Agency'
    and decision in ('Approved for Client Review','Changes Requested','Rejected')
    and (reviewer_id is null or reviewer_id = auth.uid())
  );

grant select, insert on public.campaign_creator_assignments to authenticated;
grant select, insert on public.creator_contracts to authenticated;
grant select, insert, update on public.creator_deliverables to authenticated;
grant select, insert on public.creator_draft_versions to authenticated;
grant select, insert on public.draft_review_decisions to authenticated;
revoke update, delete on public.creator_draft_versions from public, anon, authenticated;
revoke update, delete on public.campaign_creator_assignments from public, anon, authenticated;
revoke update, delete on public.creator_contracts from public, anon, authenticated;
revoke update, delete on public.draft_review_decisions from public, anon, authenticated;
revoke all on public.campaign_creator_assignments, public.creator_contracts,
  public.creator_deliverables, public.creator_draft_versions,
  public.draft_review_decisions from anon;


-- Client draft review is token-based. Only the Edge Function can create a
-- request or expose its draft URL; workspace members can inspect its status.
create table public.client_draft_review_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  draft_version_id uuid not null,
  client_id uuid not null,
  token_hash text not null unique,
  status text not null default 'pending',
  sent_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  response_note text,
  constraint client_draft_review_requests_status_check
    check (status in ('pending','approved','changes_requested','rejected','expired','revoked')),
  constraint client_draft_review_requests_expiry_check check (expires_at > created_at),
  constraint client_draft_review_requests_draft_org_fkey
    foreign key (organization_id, draft_version_id)
    references public.creator_draft_versions(organization_id, id) on delete cascade,
  constraint client_draft_review_requests_client_org_fkey
    foreign key (organization_id, client_id)
    references public.clients(organization_id, id) on delete cascade
);

create index client_draft_review_requests_org_created_idx
  on public.client_draft_review_requests(organization_id, created_at desc);
create index client_draft_review_requests_pending_expiry_idx
  on public.client_draft_review_requests(expires_at) where status = 'pending';
create unique index client_draft_review_requests_one_pending_per_version_idx
  on public.client_draft_review_requests(organization_id, draft_version_id) where status = 'pending';

alter table public.client_draft_review_requests enable row level security;
create policy client_draft_review_requests_workspace_read
  on public.client_draft_review_requests for select to authenticated
  using (public.is_org_member(organization_id) is true);
grant select on public.client_draft_review_requests to authenticated;
revoke all on public.client_draft_review_requests from public, anon;
revoke insert, update, delete on public.client_draft_review_requests from authenticated;

-- Called only by the server-side Edge Function using the service-role key.
-- SECURITY INVOKER means it runs with that caller's service-role privileges.
create or replace function public.respond_to_client_draft_review_request(
  p_token_hash text,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_request public.client_draft_review_requests%rowtype;
  v_deliverable_id uuid;
  v_status text;
  v_version_id uuid;
  v_decision text;
begin
  if p_token_hash is null or length(p_token_hash) <> 64 then
    raise exception 'This client review link is invalid or unavailable.';
  end if;
  if p_decision not in ('approved','changes_requested','rejected') then
    raise exception 'Choose approve, request changes, or reject.';
  end if;
  if length(coalesce(p_note,'')) > 2000 then
    raise exception 'The note must be 2,000 characters or fewer.';
  end if;

  select * into v_request
    from public.client_draft_review_requests
   where token_hash = p_token_hash
   for update;

  if v_request.id is null or v_request.status <> 'pending' or v_request.expires_at <= now() then
    raise exception 'This client review link is invalid, expired, or already answered.';
  end if;

  select dv.deliverable_id into v_deliverable_id
    from public.creator_draft_versions dv
   where dv.organization_id = v_request.organization_id
     and dv.id = v_request.draft_version_id;

  select status into v_status
    from public.creator_deliverables
   where organization_id = v_request.organization_id
     and id = v_deliverable_id
   for update;

  select dv.id into v_version_id
    from public.creator_draft_versions dv
   where dv.organization_id = v_request.organization_id
     and dv.deliverable_id = v_deliverable_id
   order by dv.version_number desc
   limit 1;

  if v_version_id <> v_request.draft_version_id or v_status <> 'Awaiting Client Review' then
    raise exception 'This draft is no longer awaiting client review.';
  end if;

  v_decision := case p_decision
    when 'approved' then 'Approved'
    when 'changes_requested' then 'Changes Requested'
    else 'Rejected'
  end;

  insert into public.draft_review_decisions (
    organization_id, draft_version_id, review_stage, decision,
    reviewer_id, reviewer_label, note
  ) values (
    v_request.organization_id, v_request.draft_version_id, 'Client', v_decision,
    null, 'Client reviewer', nullif(btrim(p_note),'')
  );

  update public.client_draft_review_requests
     set status = p_decision,
         responded_at = now(),
         response_note = nullif(btrim(p_note),'')
   where id = v_request.id;

  return jsonb_build_object('status', p_decision, 'responded_at', now());
end;
$function$;

revoke all on function public.respond_to_client_draft_review_request(text,text,text) from public, anon, authenticated;
grant execute on function public.respond_to_client_draft_review_request(text,text,text) to service_role;


create table public.creator_assignment_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  assignment_id uuid not null,
  token_hash text not null unique,
  status text not null default 'pending',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  response_note text,
  constraint creator_assignment_invites_status_check
    check (status in ('pending','accepted','declined','expired','revoked')),
  constraint creator_assignment_invites_expiry_check check (expires_at > created_at),
  constraint creator_assignment_invites_assignment_org_fkey
    foreign key (organization_id, assignment_id)
    references public.campaign_creator_assignments(organization_id, id) on delete cascade
);

create index creator_assignment_invites_org_created_idx
  on public.creator_assignment_invites(organization_id, created_at desc);
create index creator_assignment_invites_pending_expiry_idx
  on public.creator_assignment_invites(expires_at) where status = 'pending';
create unique index creator_assignment_invites_one_pending_per_assignment_idx
  on public.creator_assignment_invites(organization_id, assignment_id) where status = 'pending';

alter table public.creator_assignment_invites enable row level security;
create policy creator_assignment_invites_workspace_read
  on public.creator_assignment_invites for select to authenticated
  using (public.is_org_member(organization_id) is true);
grant select on public.creator_assignment_invites to authenticated;
revoke all on public.creator_assignment_invites from public, anon;
revoke insert, update, delete on public.creator_assignment_invites from authenticated;

create or replace function public.respond_to_creator_assignment_invite(
  p_token_hash text,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_invite public.creator_assignment_invites%rowtype;
  v_next_status text;
begin
  if p_token_hash is null or length(p_token_hash) <> 64 then
    raise exception 'This creator invitation link is invalid or unavailable.';
  end if;
  if p_decision not in ('accepted','declined') then
    raise exception 'Choose accept or decline.';
  end if;
  if length(coalesce(p_note,'')) > 2000 then
    raise exception 'The note must be 2,000 characters or fewer.';
  end if;

  select * into v_invite
    from public.creator_assignment_invites
   where token_hash = p_token_hash
   for update;

  if v_invite.id is null or v_invite.status <> 'pending' or v_invite.expires_at <= now() then
    raise exception 'This creator invitation is invalid, expired, or already answered.';
  end if;

  v_next_status := case p_decision when 'accepted' then 'Accepted' else 'Declined' end;
  update public.campaign_creator_assignments
     set status = v_next_status
   where organization_id = v_invite.organization_id
     and id = v_invite.assignment_id
     and status = 'Pending Response';

  if not found then
    raise exception 'This assignment is no longer awaiting a creator response.';
  end if;

  update public.creator_assignment_invites
     set status = p_decision,
         responded_at = now(),
         response_note = nullif(btrim(p_note),'')
   where id = v_invite.id;

  return jsonb_build_object('status', p_decision, 'responded_at', now());
end;
$function$;

revoke all on function public.respond_to_creator_assignment_invite(text,text,text) from public, anon, authenticated;
grant execute on function public.respond_to_creator_assignment_invite(text,text,text) to service_role;


create table public.creator_contract_signing_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  contract_id uuid not null,
  token_hash text not null unique,
  status text not null default 'pending',
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  signer_name text,
  response_note text,
  constraint creator_contract_signing_requests_status_check
    check (status in ('pending','signed','rejected','expired','revoked')),
  constraint creator_contract_signing_requests_expiry_check check (expires_at > created_at),
  constraint creator_contract_signing_requests_contract_org_fkey
    foreign key (organization_id, contract_id)
    references public.creator_contracts(organization_id, id) on delete cascade
);

create index creator_contract_signing_requests_org_created_idx
  on public.creator_contract_signing_requests(organization_id, created_at desc);
create index creator_contract_signing_requests_pending_expiry_idx
  on public.creator_contract_signing_requests(expires_at) where status = 'pending';
create unique index creator_contract_signing_requests_one_pending_per_contract_idx
  on public.creator_contract_signing_requests(organization_id, contract_id) where status = 'pending';

alter table public.creator_contract_signing_requests enable row level security;
create policy creator_contract_signing_requests_workspace_read
  on public.creator_contract_signing_requests for select to authenticated
  using (public.is_org_member(organization_id) is true);
grant select on public.creator_contract_signing_requests to authenticated;
revoke all on public.creator_contract_signing_requests from public, anon;
revoke insert, update, delete on public.creator_contract_signing_requests from authenticated;

create or replace function public.respond_to_creator_contract_request(
  p_token_hash text,
  p_decision text,
  p_signer_name text default null,
  p_note text default null
)
returns jsonb
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_request public.creator_contract_signing_requests%rowtype;
  v_next_status text;
begin
  if p_token_hash is null or length(p_token_hash) <> 64 then
    raise exception 'This contract link is invalid or unavailable.';
  end if;
  if p_decision not in ('signed','rejected') then
    raise exception 'Choose sign or reject.';
  end if;
  if p_decision = 'signed' and length(btrim(coalesce(p_signer_name,''))) < 2 then
    raise exception 'Enter your full name to record the acknowledgement.';
  end if;
  if length(coalesce(p_note,'')) > 2000 then
    raise exception 'The note must be 2,000 characters or fewer.';
  end if;

  select * into v_request
    from public.creator_contract_signing_requests
   where token_hash = p_token_hash
   for update;

  if v_request.id is null or v_request.status <> 'pending' or v_request.expires_at <= now() then
    raise exception 'This contract link is invalid, expired, or already answered.';
  end if;

  v_next_status := case p_decision when 'signed' then 'Signed' else 'Rejected' end;
  update public.creator_contracts
     set status = v_next_status,
         signed_at = case when p_decision = 'signed' then now() else signed_at end,
         signed_by_name = case when p_decision = 'signed' then btrim(p_signer_name) else signed_by_name end,
         response_note = nullif(btrim(p_note),'')
   where organization_id = v_request.organization_id
     and id = v_request.contract_id
     and status = 'Pending Signature';

  if not found then
    raise exception 'This contract is no longer awaiting a creator response.';
  end if;

  update public.creator_contract_signing_requests
     set status = p_decision,
         responded_at = now(),
         signer_name = case when p_decision = 'signed' then btrim(p_signer_name) else null end,
         response_note = nullif(btrim(p_note),'')
   where id = v_request.id;

  return jsonb_build_object('status', p_decision, 'responded_at', now());
end;
$function$;

revoke all on function public.respond_to_creator_contract_request(text,text,text,text) from public, anon, authenticated;
grant execute on function public.respond_to_creator_contract_request(text,text,text,text) to service_role;

notify pgrst, 'reload schema';
commit;
