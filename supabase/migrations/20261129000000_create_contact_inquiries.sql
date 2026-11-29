-- Public contact form submissions.
-- Anonymous visitors may submit inquiries, but cannot read or modify them.

create table if not exists public.contact_inquiries (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  agency text,
  message text,
  created_at timestamptz not null default now(),

  constraint contact_inquiries_name_length
    check (char_length(btrim(name)) between 1 and 120),
  constraint contact_inquiries_email_length
    check (char_length(btrim(email)) between 3 and 254),
  constraint contact_inquiries_email_format
    check (btrim(email) ~* '^[A-Z0-9.!#$%&''*+/=?^_\x60{|}~-]+@[A-Z0-9-]+(\.[A-Z0-9-]+)+$'),
  constraint contact_inquiries_agency_length
    check (agency is null or char_length(agency) <= 160),
  constraint contact_inquiries_message_length
    check (message is null or char_length(message) <= 5000)
);

create index if not exists contact_inquiries_created_at_idx
  on public.contact_inquiries (created_at desc);

alter table public.contact_inquiries enable row level security;

drop policy if exists "Anyone can submit a contact inquiry"
  on public.contact_inquiries;

create policy "Anyone can submit a contact inquiry"
  on public.contact_inquiries
  for insert
  to anon, authenticated
  with check (
    char_length(btrim(name)) between 1 and 120
    and char_length(btrim(email)) between 3 and 254
    and btrim(email) ~* '^[A-Z0-9.!#$%&''*+/=?^_\x60{|}~-]+@[A-Z0-9-]+(\.[A-Z0-9-]+)+$'
    and (agency is null or char_length(agency) <= 160)
    and (message is null or char_length(message) <= 5000)
  );

revoke all on table public.contact_inquiries from anon, authenticated;
grant usage on schema public to anon, authenticated;
grant insert on table public.contact_inquiries to anon, authenticated;
