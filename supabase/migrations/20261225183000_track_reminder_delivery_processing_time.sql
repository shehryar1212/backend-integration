alter table public.email_reminder_deliveries add column if not exists processing_started_at timestamptz not null default now();
