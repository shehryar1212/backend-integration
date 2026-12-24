create table if not exists public.creator_final_submissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  deliverable_id uuid not null references public.creator_deliverables(id) on delete cascade,
  submission_number integer not null check (submission_number > 0),
  final_url text not null check (char_length(final_url) between 1 and 2048),
  creator_note text,
  status text not null default 'pending_review'
    check (status in ('pending_review', 'changes_requested', 'accepted')),
  review_note text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  content_asset_id uuid references public.content_assets(id) on delete set null,
  unique (organization_id, deliverable_id, submission_number)
);

create unique index if not exists creator_final_submissions_one_pending
  on public.creator_final_submissions (organization_id, deliverable_id)
  where status = 'pending_review';

create index if not exists creator_final_submissions_deliverable_latest
  on public.creator_final_submissions (organization_id, deliverable_id, submission_number desc);

alter table public.creator_final_submissions enable row level security;
revoke all on public.creator_final_submissions from anon, authenticated;
grant select on public.creator_final_submissions to authenticated;
drop policy if exists creator_final_submissions_workspace_read on public.creator_final_submissions;
create policy creator_final_submissions_workspace_read
  on public.creator_final_submissions
  for select to authenticated
  using (public.is_org_member(organization_id) is true);

create or replace function public.submit_creator_final_submission(
  p_organization_id uuid,
  p_deliverable_id uuid,
  p_final_url text,
  p_creator_note text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_deliverable public.creator_deliverables%rowtype;
  v_previous public.creator_final_submissions%rowtype;
  v_number integer;
  v_submission_id uuid;
begin
  if p_final_url is null or char_length(trim(p_final_url)) not between 1 and 2048
     or trim(p_final_url) !~* '^https?://' then
    raise exception 'Enter a valid final content URL.';
  end if;
  if coalesce(char_length(p_creator_note), 0) > 2000 then
    raise exception 'The creator note must be 2,000 characters or fewer.';
  end if;

  select * into v_deliverable
    from public.creator_deliverables
   where organization_id = p_organization_id and id = p_deliverable_id
   for update;
  if not found or v_deliverable.status <> 'Approved' then
    raise exception 'Final content can only be submitted after client approval.';
  end if;

  select * into v_previous
    from public.creator_final_submissions
   where organization_id = p_organization_id and deliverable_id = p_deliverable_id
   order by submission_number desc limit 1
   for update;

  if found and v_previous.status <> 'changes_requested' then
    raise exception 'A final submission is already awaiting review or has been accepted.';
  end if;

  select coalesce(max(submission_number), 0) + 1 into v_number
    from public.creator_final_submissions
   where organization_id = p_organization_id and deliverable_id = p_deliverable_id;

  insert into public.creator_final_submissions (
    organization_id, deliverable_id, submission_number, final_url, creator_note
  ) values (
    p_organization_id, p_deliverable_id, v_number, trim(p_final_url), nullif(trim(coalesce(p_creator_note, '')), '')
  ) returning id into v_submission_id;

  return jsonb_build_object('id', v_submission_id, 'submissionNumber', v_number);
end;
$$;

revoke all on function public.submit_creator_final_submission(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.submit_creator_final_submission(uuid, uuid, text, text) to service_role;

drop function if exists public.accept_creator_final_submission(uuid, text, text);

create or replace function public.accept_creator_final_submission(
  p_submission_id uuid,
  p_platform text,
  p_content_type text,
  p_reviewed_by uuid
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_submission public.creator_final_submissions%rowtype;
  v_deliverable public.creator_deliverables%rowtype;
  v_assignment public.campaign_creator_assignments%rowtype;
  v_campaign public.campaigns%rowtype;
  v_asset_id uuid;
begin
  if p_platform not in ('Instagram', 'TikTok', 'YouTube', 'Meta Ads', 'Website', 'Email') then
    raise exception 'Choose a valid content platform.';
  end if;
  if p_content_type not in ('video', 'image') then
    raise exception 'Choose video or image as the content type.';
  end if;

  select * into v_submission from public.creator_final_submissions
   where id = p_submission_id for update;
  if not found or v_submission.status <> 'pending_review' then
    raise exception 'This final submission is no longer awaiting review.';
  end if;

  select * into v_deliverable from public.creator_deliverables
   where organization_id = v_submission.organization_id and id = v_submission.deliverable_id
   for update;
  if not found or v_deliverable.status <> 'Approved' then
    raise exception 'The deliverable is no longer approved for final submission.';
  end if;

  select * into v_assignment from public.campaign_creator_assignments
   where organization_id = v_submission.organization_id and id = v_deliverable.assignment_id;
  select * into v_campaign from public.campaigns
   where organization_id = v_submission.organization_id and id = v_assignment.campaign_id;

  insert into public.content_assets (
    organization_id, title, creator_id, client_id, platform, content_url, content_type, date_added
  ) values (
    v_submission.organization_id, v_deliverable.title, v_assignment.creator_id,
    v_campaign.client_id, p_platform, v_submission.final_url, p_content_type, current_date
  ) returning id into v_asset_id;

  update public.creator_final_submissions
     set status = 'accepted', reviewed_at = now(), reviewed_by = p_reviewed_by, content_asset_id = v_asset_id
   where id = v_submission.id;

  update public.creator_deliverables
     set final_content_asset_id = v_asset_id
   where organization_id = v_submission.organization_id and id = v_deliverable.id;

  return v_asset_id;
end;
$$;

revoke all on function public.accept_creator_final_submission(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.accept_creator_final_submission(uuid, text, text, uuid) to service_role;
