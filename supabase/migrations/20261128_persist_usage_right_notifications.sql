do $preflight$
begin
  if to_regclass('public.notifications') is null then
    raise exception 'Expected public.notifications to exist; this migration extends the existing table.';
  end if;
  if to_regclass('public.usage_rights') is null then
    raise exception 'Expected public.usage_rights to exist.';
  end if;
  if to_regclass('public.memberships') is null then
    raise exception 'Expected public.memberships to exist.';
  end if;
  if to_regprocedure('public.is_org_member(uuid)') is null then
    raise exception 'Expected public.is_org_member(uuid) to exist.';
  end if;

  if not exists (
    select 1
      from pg_catalog.pg_class as relation
      join pg_catalog.pg_namespace as schema_row
        on schema_row.oid = relation.relnamespace
     where schema_row.nspname = 'public'
       and relation.relname = 'notifications'
       and relation.relrowsecurity
  ) then
    raise exception 'RLS must remain enabled on public.notifications.';
  end if;

  if not exists (
    select 1
      from pg_catalog.pg_policies as policy
     where policy.schemaname = 'public'
       and policy.tablename = 'notifications'
       and policy.policyname = 'Users can access own notifications'
       and policy.cmd = 'ALL'
       and policy.roles = array['authenticated']::name[]
       and coalesce(policy.qual, '') like '%user_id%'
       and coalesce(policy.qual, '') like '%auth.uid%'
       and coalesce(policy.qual, '') like '%is_org_member%'
       and coalesce(policy.with_check, '') like '%user_id%'
       and coalesce(policy.with_check, '') like '%auth.uid%'
       and coalesce(policy.with_check, '') like '%is_org_member%'
  ) then
    raise exception 'The existing per-user organization notification policy is unexpected; review it before applying this migration.';
  end if;

  if exists (
    select 1
      from public.notifications
     where user_id is null
  ) then
    raise exception 'Existing notifications without user_id cannot be safely assigned to a user.';
  end if;
end;
$preflight$;

do $usage_rights_key$
declare
  table_oid oid := 'public.usage_rights'::regclass;
  key_columns smallint[];
  matching_count integer;
  matching_validated boolean;
  matching_deferrable boolean;
begin
  select array_agg(attribute.attnum::smallint order by expected.ordinality)
    into key_columns
    from unnest(array['organization_id', 'id']::text[])
      with ordinality as expected(column_name, ordinality)
    join pg_catalog.pg_attribute as attribute
      on attribute.attrelid = table_oid
     and attribute.attname = expected.column_name
     and attribute.attnum > 0
     and not attribute.attisdropped;

  if array_length(key_columns, 1) is distinct from 2 then
    raise exception 'public.usage_rights must contain organization_id and id.';
  end if;

  select count(*), bool_and(con.convalidated), bool_or(con.condeferrable)
    into matching_count, matching_validated, matching_deferrable
    from pg_catalog.pg_constraint as con
   where con.conrelid = table_oid
     and con.contype in ('p', 'u')
     and con.conkey = key_columns;

  if matching_count > 1 then
    raise exception 'Multiple equivalent unique keys exist on public.usage_rights.';
  elsif matching_count = 1 then
    if not matching_validated or matching_deferrable then
      raise exception 'The organization-scoped Usage Right key must be validated and non-deferrable.';
    end if;
  else
    if exists (
      select 1
        from pg_catalog.pg_constraint as con
       where con.conrelid = table_oid
         and con.conname = 'usage_rights_organization_id_id_key'
    ) then
      raise exception 'Constraint name usage_rights_organization_id_id_key is already used by a different constraint.';
    end if;

    alter table public.usage_rights
      add constraint usage_rights_organization_id_id_key
      unique (organization_id, id);
  end if;
end;
$usage_rights_key$;

alter table public.notifications
  add column if not exists category text,
  add column if not exists event_key text,
  add column if not exists usage_right_id uuid,
  add column if not exists read_at timestamptz,
  add column if not exists resolved_at timestamptz,
  add column if not exists last_occurrence_at timestamptz,
  add column if not exists updated_at timestamptz;

update public.notifications
   set event_key = coalesce(event_key, 'legacy:' || id::text),
       category = coalesce(
         category,
         case
           when notification_type in ('expired', 'expiring_soon', 'pending_approval')
             then notification_type
           else null
         end
       ),
       read_at = coalesce(
         read_at,
         case when is_read then coalesce(created_at, now()) else null end
       ),
       created_at = coalesce(created_at, now()),
       last_occurrence_at = coalesce(last_occurrence_at, created_at, now()),
       updated_at = coalesce(updated_at, created_at, now());

alter table public.notifications
  alter column user_id set not null,
  alter column event_key set not null,
  alter column created_at set default now(),
  alter column created_at set not null,
  alter column last_occurrence_at set default now(),
  alter column last_occurrence_at set not null,
  alter column updated_at set default now(),
  alter column updated_at set not null;

do $notification_constraints$
declare
  notification_table oid := 'public.notifications'::regclass;
  rights_table oid := 'public.usage_rights'::regclass;
  notification_org_attnum smallint;
  notification_user_attnum smallint;
  notification_event_attnum smallint;
  notification_right_attnum smallint;
  rights_org_attnum smallint;
  rights_id_attnum smallint;
  expected_key smallint[];
  existing_constraint record;
begin
  select attnum::smallint into notification_org_attnum
    from pg_catalog.pg_attribute
   where attrelid = notification_table and attname = 'organization_id'
     and attnum > 0 and not attisdropped;
  select attnum::smallint into notification_user_attnum
    from pg_catalog.pg_attribute
   where attrelid = notification_table and attname = 'user_id'
     and attnum > 0 and not attisdropped;
  select attnum::smallint into notification_event_attnum
    from pg_catalog.pg_attribute
   where attrelid = notification_table and attname = 'event_key'
     and attnum > 0 and not attisdropped;
  select attnum::smallint into notification_right_attnum
    from pg_catalog.pg_attribute
   where attrelid = notification_table and attname = 'usage_right_id'
     and attnum > 0 and not attisdropped;
  select attnum::smallint into rights_org_attnum
    from pg_catalog.pg_attribute
   where attrelid = rights_table and attname = 'organization_id'
     and attnum > 0 and not attisdropped;
  select attnum::smallint into rights_id_attnum
    from pg_catalog.pg_attribute
   where attrelid = rights_table and attname = 'id'
     and attnum > 0 and not attisdropped;

  expected_key := array[
    notification_org_attnum,
    notification_user_attnum,
    notification_event_attnum
  ]::smallint[];

  select *
    into existing_constraint
    from pg_catalog.pg_constraint as con
   where con.conrelid = notification_table
     and con.conname = 'notifications_organization_user_event_key';

  if found then
    if existing_constraint.contype <> 'u'
       or existing_constraint.conkey <> expected_key
       or not existing_constraint.convalidated
       or existing_constraint.condeferrable then
      raise exception 'Existing notifications_organization_user_event_key has an unexpected definition.';
    end if;
  else
    alter table public.notifications
      add constraint notifications_organization_user_event_key
      unique (organization_id, user_id, event_key);
  end if;

  if not exists (
    select 1
      from pg_catalog.pg_constraint as con
     where con.conrelid = notification_table
       and con.conname = 'notifications_category_check'
  ) then
    alter table public.notifications
      add constraint notifications_category_check
      check (
        category is null
        or category in ('expired', 'expiring_soon', 'pending_approval')
      ) not valid;
  end if;

  alter table public.notifications
    validate constraint notifications_category_check;

  select *
    into existing_constraint
    from pg_catalog.pg_constraint as con
   where con.conrelid = notification_table
     and con.conname = 'notifications_usage_rights_org_usage_right_fkey';

  if found then
    if existing_constraint.contype <> 'f'
       or existing_constraint.conkey <> array[
         notification_org_attnum, notification_right_attnum
       ]::smallint[]
       or existing_constraint.confrelid <> rights_table
       or existing_constraint.confkey <> array[
         rights_org_attnum, rights_id_attnum
       ]::smallint[]
       or existing_constraint.confdeltype <> 'n'
       or existing_constraint.confdelsetcols <> array[
         notification_right_attnum
       ]::smallint[]
       or not existing_constraint.convalidated then
      raise exception 'Existing notification-to-Usage-Right constraint has an unexpected definition.';
    end if;
  else
    alter table public.notifications
      add constraint notifications_usage_rights_org_usage_right_fkey
      foreign key (organization_id, usage_right_id)
      references public.usage_rights (organization_id, id)
      on delete set null (usage_right_id);
  end if;
end;
$notification_constraints$;

create index if not exists notifications_user_active_last_occurrence_idx
  on public.notifications (organization_id, user_id, last_occurrence_at desc)
  where resolved_at is null;

create or replace function public.reconcile_usage_right_notifications(
  p_organization_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_user_id uuid;
  v_now timestamptz;
  v_today date;
  v_expiring_window_days integer;
  v_events jsonb;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication is required to reconcile notifications.';
  end if;

  if p_organization_id is null
     or not public.is_org_member(p_organization_id) then
    raise exception 'Organization access is denied.';
  end if;

  v_now := clock_timestamp();
  v_today := (v_now at time zone 'UTC')::date;

  select coalesce(settings.expiring_soon_window_days, 30)
    into v_expiring_window_days
    from public.workspace_settings as settings
   where settings.organization_id = p_organization_id;
  if not found or v_expiring_window_days is null then
    v_expiring_window_days := 30;
  end if;

  with eligible_rights as (
    select
      right_row.id,
      right_row.expiration_date,
      right_row.start_date,
      right_row.manual_status,
      asset.title as asset_title,
      client.brand_name,
      case
        when right_row.expiration_date < v_today
          or right_row.manual_status = 'Expired'
          then 'expired'
        when right_row.manual_status = 'Pending Approval'
          then 'pending_approval'
        when right_row.manual_status = 'Restricted'
          then null
        when right_row.start_date > v_today
          then null
        when right_row.manual_status = 'Expiring Soon'
          or right_row.expiration_date <= v_today + v_expiring_window_days
          then 'expiring_soon'
        else null
      end as category
    from public.usage_rights as right_row
    join public.content_assets as asset
      on asset.id = right_row.content_asset_id
     and asset.organization_id = right_row.organization_id
     and asset.creator_id = right_row.creator_id
     and (asset.client_id is null or asset.client_id = right_row.client_id)
    join public.clients as client
      on client.id = right_row.client_id
     and client.organization_id = right_row.organization_id
    where right_row.organization_id = p_organization_id
      and right_row.creator_id is not null
      and right_row.content_asset_id is not null
      and right_row.client_id is not null
      and nullif(btrim(right_row.permission_type), '') is not null
      and cardinality(right_row.allowed_platforms) > 0
      and right_row.allowed_platforms <@ array[
        'Instagram', 'TikTok', 'YouTube', 'Meta Ads', 'Website', 'Email'
      ]::text[]
      and cardinality(right_row.usage_types) > 0
      and right_row.usage_types <@ array[
        'organic', 'paid advertising', 'website', 'email', 'other'
      ]::text[]
      and right_row.territory in (
        'United States',
        'United Kingdom',
        'Australia',
        'US & UK',
        'US, UK & Australia',
        'Worldwide'
      )
      and right_row.start_date is not null
      and right_row.expiration_date is not null
      and right_row.expiration_date >= right_row.start_date
      and right_row.manual_status in (
        'Active',
        'Expiring Soon',
        'Expired',
        'Pending Approval',
        'Restricted'
      )
      and (
        nullif(btrim(right_row.permission_evidence), '') is not null
        or right_row.document_id is not null
      )
      and (
        right_row.document_id is null
        or exists (
          select 1
            from public.documents as document
           where document.id = right_row.document_id
             and document.organization_id = right_row.organization_id
        )
      )
      and exists (
        select 1
          from public.creators as creator
         where creator.id = right_row.creator_id
           and creator.organization_id = right_row.organization_id
      )
  ),
  event_rows as (
    select
      eligible.id,
      eligible.expiration_date,
      eligible.category,
      'usage-right:' || eligible.id::text || ':' || eligible.category as event_key,
      case eligible.category
        when 'expired' then 'Expired: ' || eligible.asset_title
        when 'expiring_soon' then 'Expiring in '
          || (eligible.expiration_date - v_today)::text
          || 'd: ' || eligible.asset_title
        when 'pending_approval' then 'Pending approval: ' || eligible.asset_title
      end as title,
      case eligible.category
        when 'expired' then
          case
            when eligible.expiration_date < v_today then
              eligible.brand_name || ' license expired on '
              || to_char(eligible.expiration_date, 'YYYY-MM-DD')
              || '. Pause paid placements.'
            else eligible.brand_name || ' license is marked expired. Pause paid placements.'
          end
        when 'expiring_soon' then
          eligible.brand_name || ' permission ends '
          || to_char(eligible.expiration_date, 'YYYY-MM-DD') || '.'
        when 'pending_approval' then
          'Signed agreement required before campaign launch for '
          || eligible.brand_name || '.'
      end as message
    from eligible_rights as eligible
    where eligible.category is not null
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'usage_right_id', event_rows.id,
        'category', event_rows.category,
        'event_key', event_rows.event_key,
        'title', event_rows.title,
        'message', event_rows.message
      )
      order by event_rows.expiration_date, event_rows.id
    ),
    '[]'::jsonb
  )
    into v_events
    from event_rows;

  update public.notifications as notification
     set resolved_at = v_now,
         updated_at = v_now
   where notification.organization_id = p_organization_id
     and notification.user_id = v_user_id
     and notification.event_key like 'usage-right:%'
     and notification.resolved_at is null
     and not exists (
       select 1
         from jsonb_to_recordset(v_events) as desired(event_key text)
        where desired.event_key = notification.event_key
     );

  insert into public.notifications as current_notification (
    organization_id,
    user_id,
    usage_right_id,
    title,
    message,
    notification_type,
    category,
    is_read,
    read_at,
    resolved_at,
    event_key,
    created_at,
    last_occurrence_at,
    updated_at
  )
  select
    p_organization_id,
    v_user_id,
    notification_event.usage_right_id,
    notification_event.title,
    notification_event.message,
    notification_event.category,
    notification_event.category,
    false,
    null,
    null,
    notification_event.event_key,
    v_now,
    v_now,
    v_now
  from jsonb_to_recordset(v_events) as notification_event(
    usage_right_id uuid,
    category text,
    event_key text,
    title text,
    message text
  )
  on conflict (organization_id, user_id, event_key)
  do update
     set usage_right_id = excluded.usage_right_id,
         title = excluded.title,
         message = excluded.message,
         notification_type = excluded.notification_type,
         category = excluded.category,
         is_read = case
           when current_notification.resolved_at is not null then false
           else current_notification.is_read
         end,
         read_at = case
           when current_notification.resolved_at is not null then null
           else current_notification.read_at
         end,
         resolved_at = null,
         last_occurrence_at = case
           when current_notification.resolved_at is not null then v_now
           else current_notification.last_occurrence_at
         end,
         updated_at = v_now;
end;
$function$;

alter function public.reconcile_usage_right_notifications(uuid) owner to postgres;
revoke all on function public.reconcile_usage_right_notifications(uuid)
  from public, anon, authenticated;
grant execute on function public.reconcile_usage_right_notifications(uuid)
  to authenticated;

do $notification_privileges$
declare
  column_row record;
  privilege_name text;
begin
  for column_row in
    select attribute.attname
      from pg_catalog.pg_attribute as attribute
     where attribute.attrelid = 'public.notifications'::regclass
       and attribute.attnum > 0
       and not attribute.attisdropped
  loop
    execute format(
      'revoke all privileges (%I) on table public.notifications from public, anon, authenticated',
      column_row.attname
    );
  end loop;

  revoke all privileges on table public.notifications
    from public, anon, authenticated;

  grant select on table public.notifications to authenticated;
  grant update (is_read, read_at, updated_at)
    on table public.notifications to authenticated;

  foreach privilege_name in array array[
    'SELECT', 'INSERT', 'UPDATE', 'DELETE',
    'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'
  ]
  loop
    if has_table_privilege('anon', 'public.notifications', privilege_name) then
      raise exception 'anon retains effective % on public.notifications.', privilege_name;
    end if;
  end loop;

  foreach privilege_name in array array[
    'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
    'REFERENCES', 'TRIGGER', 'MAINTAIN'
  ]
  loop
    if has_table_privilege('authenticated', 'public.notifications', privilege_name) then
      raise exception 'authenticated retains effective % on public.notifications.', privilege_name;
    end if;
  end loop;

  foreach privilege_name in array array['INSERT', 'REFERENCES']
  loop
    if exists (
      select 1
        from pg_catalog.pg_attribute as attribute
       where attribute.attrelid = 'public.notifications'::regclass
         and attribute.attnum > 0
         and not attribute.attisdropped
         and has_column_privilege(
           'authenticated',
           'public.notifications'::regclass,
           attribute.attnum,
           privilege_name
         )
    ) then
      raise exception 'authenticated retains effective column % on public.notifications.', privilege_name;
    end if;
  end loop;

  foreach privilege_name in array array[
    'SELECT', 'INSERT', 'UPDATE', 'REFERENCES'
  ]
  loop
    if exists (
      select 1
        from pg_catalog.pg_attribute as attribute
       where attribute.attrelid = 'public.notifications'::regclass
         and attribute.attnum > 0
         and not attribute.attisdropped
         and has_column_privilege(
           'anon',
           'public.notifications'::regclass,
           attribute.attnum,
           privilege_name
         )
    ) then
      raise exception 'anon retains effective column % on public.notifications.', privilege_name;
    end if;
  end loop;

  if exists (
    select 1
      from pg_catalog.pg_attribute as attribute
     where attribute.attrelid = 'public.notifications'::regclass
       and attribute.attnum > 0
       and not attribute.attisdropped
       and attribute.attname not in ('is_read', 'read_at', 'updated_at')
       and has_column_privilege(
         'authenticated',
         'public.notifications'::regclass,
         attribute.attnum,
         'UPDATE'
       )
  ) then
    raise exception 'authenticated retains UPDATE on notification fields outside read state.';
  end if;
end;
$notification_privileges$;

notify pgrst, 'reload schema';
