begin;

create table public.client_portal_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null,
  email text not null,
  role text not null,
  token_hash text not null unique,
  status text not null default 'Invited',
  invited_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  constraint client_portal_invites_role_check check (role in ('Reviewer','Viewer')),
  constraint client_portal_invites_status_check check (status in ('Invited','Active','Expired','Revoked')),
  constraint client_portal_invites_email_check check (email = lower(btrim(email)) and length(email) > 3),
  constraint client_portal_invites_expiry_check check (expires_at > created_at),
  constraint client_portal_invites_client_org_fkey
    foreign key (organization_id,client_id)
    references public.clients(organization_id,id) on delete cascade
);

create index client_portal_invites_org_client_idx
  on public.client_portal_invites(organization_id,client_id,created_at desc);
create unique index client_portal_invites_one_live_email_idx
  on public.client_portal_invites(organization_id,client_id,email)
  where status in ('Invited','Active');

alter table public.client_portal_invites enable row level security;
create policy client_portal_invites_workspace_read
  on public.client_portal_invites for select to authenticated
  using (public.is_org_member(organization_id) is true);
grant select on public.client_portal_invites to authenticated;
revoke all on public.client_portal_invites from public, anon;
revoke insert, update, delete on public.client_portal_invites from authenticated;

notify pgrst, 'reload schema';
commit;
