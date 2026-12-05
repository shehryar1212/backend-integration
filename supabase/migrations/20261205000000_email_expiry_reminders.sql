begin;

alter table public.workspace_settings
  add column if not exists email_reminders_enabled boolean not null default true,
  add column if not exists email_reminder_recipients text[] not null default '{}';

create table if not exists public.email_reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  recipient_email text not null,
  reminder_date date not null,
  status text not null default 'processing'
    check (status in ('processing', 'sent', 'failed')),
  event_count integer not null default 0 check (event_count >= 0),
  error_message text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  constraint email_reminder_deliveries_org_recipient_date_key
    unique (organization_id, recipient_email, reminder_date)
);

create index if not exists email_reminder_deliveries_date_idx
  on public.email_reminder_deliveries (reminder_date desc, status);

alter table public.email_reminder_deliveries enable row level security;
revoke all privileges on table public.email_reminder_deliveries from public, anon, authenticated;
grant all privileges on table public.email_reminder_deliveries to service_role;

comment on column public.workspace_settings.email_reminders_enabled is
  'Whether daily email expiry digests are enabled for this workspace.';
comment on column public.workspace_settings.email_reminder_recipients is
  'Workspace email recipients for expiry digests. The signed-in account email is prefilled in Workspace Settings.';
comment on table public.email_reminder_deliveries is
  'Service-role-only idempotency log for daily expiry reminder emails.';

notify pgrst, 'reload schema';
commit;
