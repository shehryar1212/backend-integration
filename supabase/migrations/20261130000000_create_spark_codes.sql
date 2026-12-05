begin;

do $preflight$
declare
  v_usage_rights oid := to_regclass('public.usage_rights');
  v_content_assets oid := to_regclass('public.content_assets');
  v_usage_key smallint[];
  v_asset_key smallint[];
begin
  if v_usage_rights is null or v_content_assets is null then
    raise exception 'Expected public.usage_rights and public.content_assets to exist.';
  end if;

  if to_regprocedure('public.is_org_member(uuid)') is null then
    raise exception 'Expected public.is_org_member(uuid) to exist.';
  end if;

  select array_agg(att.attnum::smallint order by expected.ordinality)
    into v_usage_key
    from unnest(array['organization_id', 'id']::text[])
      with ordinality as expected(column_name, ordinality)
    join pg_catalog.pg_attribute as att
      on att.attrelid = v_usage_rights
     and att.attname = expected.column_name
     and att.attnum > 0
     and not att.attisdropped;

  select array_agg(att.attnum::smallint order by expected.ordinality)
    into v_asset_key
    from unnest(array['organization_id', 'id']::text[])
      with ordinality as expected(column_name, ordinality)
    join pg_catalog.pg_attribute as att
      on att.attrelid = v_content_assets
     and att.attname = expected.column_name
     and att.attnum > 0
     and not att.attisdropped;

  if array_length(v_usage_key, 1) <> 2
     or not exists (
       select 1 from pg_catalog.pg_constraint
        where conrelid = v_usage_rights
          and contype in ('p', 'u')
          and conkey = v_usage_key
          and convalidated
          and not condeferrable
     ) then
    raise exception 'public.usage_rights requires a validated, non-deferrable unique key on (organization_id, id).';
  end if;

  if array_length(v_asset_key, 1) <> 2
     or not exists (
       select 1 from pg_catalog.pg_constraint
        where conrelid = v_content_assets
          and contype in ('p', 'u')
          and conkey = v_asset_key
          and convalidated
          and not condeferrable
     ) then
    raise exception 'public.content_assets requires a validated, non-deferrable unique key on (organization_id, id).';
  end if;
end;
$preflight$;

create table public.spark_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  content_asset_id uuid not null,
  usage_right_id uuid not null,
  code text not null,
  start_date date not null,
  expiration_date date not null,
  duration_days integer not null,
  status text not null default 'Active',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint spark_codes_code_not_blank
    check (length(btrim(code)) > 0),
  constraint spark_codes_valid_dates
    check (expiration_date >= start_date),
  constraint spark_codes_valid_duration
    check (duration_days > 0),
  constraint spark_codes_valid_status
    check (status in ('Active', 'Expired', 'Revoked')),
  constraint spark_codes_content_asset_org_fkey
    foreign key (organization_id, content_asset_id)
    references public.content_assets (organization_id, id)
    on delete cascade,
  constraint spark_codes_usage_right_org_fkey
    foreign key (organization_id, usage_right_id)
    references public.usage_rights (organization_id, id)
    on delete cascade
);

create index spark_codes_org_expiration_idx
  on public.spark_codes (organization_id, expiration_date);

create index spark_codes_org_asset_idx
  on public.spark_codes (organization_id, content_asset_id);

alter table public.spark_codes enable row level security;

create policy spark_codes_workspace_access
  on public.spark_codes
  as permissive
  for all
  to authenticated
  using (
    public.is_org_member(organization_id) is true
    and exists (
      select 1
        from public.usage_rights as right_row
       where right_row.id = spark_codes.usage_right_id
         and right_row.organization_id = spark_codes.organization_id
         and right_row.content_asset_id = spark_codes.content_asset_id
    )
  )
  with check (
    public.is_org_member(organization_id) is true
    and exists (
      select 1
        from public.usage_rights as right_row
       where right_row.id = spark_codes.usage_right_id
         and right_row.organization_id = spark_codes.organization_id
         and right_row.content_asset_id = spark_codes.content_asset_id
    )
  );

revoke all privileges on table public.spark_codes from public, anon;
grant select, insert, update, delete on table public.spark_codes to authenticated;

notify pgrst, 'reload schema';

commit;
