begin;

create table public.campaign_impression_targets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  campaign_id uuid not null,
  target_impressions bigint not null check (target_impressions > 0),
  actual_impressions bigint not null default 0 check (actual_impressions >= 0),
  last_reported_at timestamptz not null default now(),
  updated_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  constraint campaign_impression_targets_campaign_org_fkey
    foreign key (organization_id,campaign_id)
    references public.campaigns(organization_id,id) on delete cascade,
  constraint campaign_impression_targets_one_per_campaign unique (organization_id,campaign_id)
);

alter table public.campaign_impression_targets enable row level security;
create policy campaign_impression_targets_workspace_read
  on public.campaign_impression_targets for select to authenticated
  using (public.is_org_member(organization_id) is true);
create policy campaign_impression_targets_workspace_insert
  on public.campaign_impression_targets for insert to authenticated
  with check (public.can_write_org(organization_id) is true and updated_by = auth.uid());
create policy campaign_impression_targets_workspace_update
  on public.campaign_impression_targets for update to authenticated
  using (public.can_write_org(organization_id) is true)
  with check (public.can_write_org(organization_id) is true and updated_by = auth.uid());

grant select, insert, update on public.campaign_impression_targets to authenticated;
revoke all on public.campaign_impression_targets from public, anon;

notify pgrst, 'reload schema';
commit;
