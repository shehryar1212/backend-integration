-- Secure, organization-scoped audit history and row-level audit events.
-- Apply only after reviewing the live schema and verifying every precondition.

do $preflight$
declare
  audit_table oid;
  audit_owner name;
  audit_rls_enabled boolean;
  audit_rls_forced boolean;
  migration_is_superuser boolean;
  existing_policy record;
  policy_count integer;
  normalized_qual text;
  normalized_check text;
  policy_is_legacy boolean;
  policy_is_migrated boolean;
  requirement record;
  audit_requirement record;
  attribute_type oid;
  attribute_category "char";
  attribute_not_null boolean;
  attribute_has_default boolean;
  actor_attnum smallint;
  actor_fk_count integer;
begin
  select c.oid, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity
    into audit_table, audit_owner, audit_rls_enabled, audit_rls_forced
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = 'audit_logs'
     and c.relkind in ('r', 'p');

  if audit_table is null then
    raise exception 'Expected public.audit_logs to exist.';
  end if;
  if not audit_rls_enabled then
    raise exception 'RLS must remain enabled on public.audit_logs.';
  end if;
  if audit_rls_forced then
    raise exception
      'public.audit_logs has FORCE ROW LEVEL SECURITY enabled. Review the trigger-writer ownership and RLS design before proceeding; this migration does not change FORCE RLS.';
  end if;

  select rolsuper
    into migration_is_superuser
    from pg_roles
   where rolname = current_user;
  if not coalesce(migration_is_superuser, false)
     and current_user::name <> audit_owner
     and not pg_has_role(current_user, audit_owner, 'MEMBER') then
    raise exception
      'The migration role must own public.audit_logs or be able to assume its owner role so the trusted trigger writer can bypass non-FORCE RLS.';
  end if;

  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    raise exception 'Expected the Supabase service_role to exist.';
  end if;

  select count(*)
    into policy_count
    from pg_policies
   where schemaname = 'public'
     and tablename = 'audit_logs';

  if policy_count <> 1 then
    raise exception
      'Expected exactly one existing policy on public.audit_logs; found %. Review additional policies before applying this migration.',
      policy_count;
  end if;

  select policyname, permissive, roles, cmd, qual, with_check
    into existing_policy
    from pg_policies
   where schemaname = 'public'
     and tablename = 'audit_logs';

  if existing_policy.policyname <> 'Organization members can access audit logs'
     or existing_policy.permissive <> 'PERMISSIVE' then
    raise exception
      'The existing audit_logs policy name or mode differs from the confirmed policy; review it before applying this migration.';
  end if;

  normalized_qual := lower(regexp_replace(
    coalesce(existing_policy.qual, ''),
    '[[:space:]()]',
    '',
    'g'
  ));
  normalized_check := lower(regexp_replace(
    coalesce(existing_policy.with_check, ''),
    '[[:space:]()]',
    '',
    'g'
  ));

  policy_is_legacy :=
    existing_policy.cmd = 'ALL'
    and normalized_qual in (
      'is_org_memberorganization_id',
      'public.is_org_memberorganization_id'
    )
    and normalized_check in (
      'is_org_memberorganization_id',
      'public.is_org_memberorganization_id'
    );

  policy_is_migrated :=
    existing_policy.cmd = 'SELECT'
    and array_length(existing_policy.roles, 1) = 1
    and existing_policy.roles[1] = 'authenticated'::name
    and normalized_qual in (
      'is_org_memberorganization_id',
      'public.is_org_memberorganization_id'
    )
    and existing_policy.with_check is null;

  if not policy_is_legacy and not policy_is_migrated then
    raise exception
      'The existing audit_logs policy has an unexpected definition or role set; review it before applying this migration.';
  end if;

  if not exists (
    select 1
      from pg_attribute
     where attrelid = audit_table
       and attname = 'actor_id'
       and attnum > 0
       and not attisdropped
       and atttypid = 'uuid'::regtype
       and not attnotnull
  ) then
    raise exception 'Expected nullable UUID column public.audit_logs.actor_id.';
  end if;

  for audit_requirement in
    select *
      from (values
        ('id', 'uuid', true, true),
        ('organization_id', 'uuid', true, false),
        ('action', 'text', true, false),
        ('entity_type', 'text', false, false),
        ('entity_id', 'uuid', false, false),
        ('entity_label', 'text', false, false),
        ('actor_id', 'uuid', false, false),
        ('created_at', 'timestamp with time zone', false, true)
      ) as required_audit_columns(column_name, expected_type, must_be_not_null, must_have_default)
  loop
    select a.atttypid, a.attnotnull, a.atthasdef
      into attribute_type, attribute_not_null, attribute_has_default
      from pg_attribute as a
     where a.attrelid = audit_table
       and a.attname = audit_requirement.column_name
       and a.attnum > 0
       and not a.attisdropped;

    if attribute_type is null then
      raise exception
        'Expected public.audit_logs.% column.',
        audit_requirement.column_name;
    end if;

    if attribute_type <> to_regtype(audit_requirement.expected_type) then
      raise exception
        'Expected public.audit_logs.% to have type %, found %.',
        audit_requirement.column_name,
        audit_requirement.expected_type,
        format_type(attribute_type, null);
    end if;

    if audit_requirement.must_be_not_null and not attribute_not_null then
      raise exception
        'Expected public.audit_logs.% to be NOT NULL.',
        audit_requirement.column_name;
    end if;

    if audit_requirement.must_have_default and not attribute_has_default then
      raise exception
        'Expected public.audit_logs.% to have a default because the audit writer omits it.',
        audit_requirement.column_name;
    end if;
  end loop;

  select attnum::smallint
    into actor_attnum
    from pg_attribute
   where attrelid = audit_table
     and attname = 'actor_id'
     and attnum > 0
     and not attisdropped;

  select count(*)
    into actor_fk_count
    from pg_constraint as fk
   where fk.contype = 'f'
     and fk.conrelid = audit_table
     and fk.confrelid = 'auth.users'::regclass
     and fk.conkey = array[actor_attnum]::smallint[]
     and fk.confkey = array[
       (
         select attnum::smallint
           from pg_attribute
          where attrelid = 'auth.users'::regclass
            and attname = 'id'
            and attnum > 0
            and not attisdropped
       )
     ]::smallint[];

  if actor_fk_count <> 1 then
    raise exception
      'Expected exactly one public.audit_logs.actor_id foreign key to auth.users(id); found %.',
      actor_fk_count;
  end if;

  for requirement in
    select *
    from (values
      ('clients', 'id', 'uuid'),
      ('clients', 'organization_id', 'uuid'),
      ('clients', 'brand_name', null),
      ('clients', 'industry', null),
      ('clients', 'primary_market', null),
      ('creators', 'id', 'uuid'),
      ('creators', 'organization_id', 'uuid'),
      ('creators', 'full_name', null),
      ('creators', 'primary_platform', null),
      ('creators', 'country', null),
      ('creator_clients', 'organization_id', 'uuid'),
      ('creator_clients', 'creator_id', 'uuid'),
      ('creator_clients', 'client_id', 'uuid'),
      ('content_assets', 'id', 'uuid'),
      ('content_assets', 'organization_id', 'uuid'),
      ('content_assets', 'title', null),
      ('content_assets', 'creator_id', 'uuid'),
      ('content_assets', 'client_id', 'uuid'),
      ('content_assets', 'platform', null),
      ('content_assets', 'content_type', null),
      ('content_assets', 'date_added', null),
      ('content_assets', 'duration_or_format', null),
      ('usage_rights', 'id', 'uuid'),
      ('usage_rights', 'organization_id', 'uuid'),
      ('usage_rights', 'creator_id', 'uuid'),
      ('usage_rights', 'content_asset_id', 'uuid'),
      ('usage_rights', 'client_id', 'uuid'),
      ('usage_rights', 'permission_type', null),
      ('usage_rights', 'allowed_platforms', null),
      ('usage_rights', 'usage_types', null),
      ('usage_rights', 'territory', null),
      ('usage_rights', 'start_date', null),
      ('usage_rights', 'expiration_date', null),
      ('usage_rights', 'exclusivity_terms', 'string'),
      ('usage_rights', 'usage_restrictions', 'string'),
      ('usage_rights', 'document_id', 'uuid'),
      ('usage_rights', 'document_name', null),
      ('usage_rights', 'permission_evidence', 'string'),
      ('usage_rights', 'manual_status', null),
      ('campaigns', 'id', 'uuid'),
      ('campaigns', 'organization_id', 'uuid'),
      ('campaigns', 'name', null),
      ('campaigns', 'client_id', 'uuid'),
      ('campaigns', 'start_date', null),
      ('campaigns', 'end_date', null),
      ('campaigns', 'intended_platforms', null),
      ('campaigns', 'intended_usage_types', null),
      ('campaigns', 'target_territory', null),
      ('campaigns', 'status', null),
      ('campaign_assets', 'organization_id', 'uuid'),
      ('campaign_assets', 'campaign_id', 'uuid'),
      ('campaign_assets', 'content_asset_id', 'uuid')
    ) as required(table_name, column_name, expected_type)
  loop
    if to_regclass(format('%I.%I', 'public', requirement.table_name)) is null then
      raise exception 'Expected business table public.% to exist.', requirement.table_name;
    end if;

    select a.atttypid
      into attribute_type
      from pg_attribute as a
     where a.attrelid = to_regclass(format('%I.%I', 'public', requirement.table_name))
       and a.attname = requirement.column_name
       and a.attnum > 0
       and not a.attisdropped;

    if attribute_type is null then
      raise exception
        'Expected public.%.% based on the application Supabase service payloads.',
        requirement.table_name,
        requirement.column_name;
    end if;

    if requirement.expected_type = 'uuid'
       and attribute_type <> 'uuid'::regtype then
      raise exception
        'Expected public.%.% to be UUID, found %.',
        requirement.table_name,
        requirement.column_name,
        format_type(attribute_type, null);
    end if;

    if requirement.expected_type = 'string' then
      select t.typcategory
        into attribute_category
        from pg_type as t
       where t.oid = attribute_type;

      if attribute_category <> 'S' then
        raise exception
          'Expected public.%.% to have a string-compatible type for btrim, found %.',
          requirement.table_name,
          requirement.column_name,
          format_type(attribute_type, null);
      end if;
    end if;
  end loop;

  if exists (
    select 1
      from pg_attribute
     where attrelid = audit_table
       and attname = 'details'
       and attnum > 0
       and not attisdropped
       and atttypid <> 'jsonb'::regtype
  ) then
    raise exception 'public.audit_logs.details exists but is not JSONB.';
  end if;

  if not exists (
    select 1
      from pg_attribute
     where attrelid = audit_table
       and attname = 'created_at'
       and attnum > 0
       and not attisdropped
       and atttypid = 'timestamptz'::regtype
  ) then
    raise exception 'Expected TIMESTAMPTZ column public.audit_logs.created_at.';
  end if;

  if not exists (
    select 1
      from pg_attribute
     where attrelid = audit_table
       and attname = 'entity_id'
       and attnum > 0
       and not attisdropped
       and atttypid = 'uuid'::regtype
  ) then
    raise exception 'Expected UUID column public.audit_logs.entity_id.';
  end if;

  if not exists (
    select 1
      from pg_attribute
     where attrelid = audit_table
       and attname = 'organization_id'
       and attnum > 0
       and not attisdropped
       and atttypid = 'uuid'::regtype
       and attnotnull
  ) then
    raise exception 'Expected NOT NULL UUID column public.audit_logs.organization_id.';
  end if;
end;
$preflight$;

alter table public.audit_logs
  add column if not exists details jsonb;

update public.audit_logs
   set details = '{}'::jsonb
 where details is null;

alter table public.audit_logs
  alter column details set default '{}'::jsonb,
  alter column details set not null;

do $actor_fk$
declare
  audit_table oid := 'public.audit_logs'::regclass;
  actor_attnum smallint;
  auth_id_attnum smallint;
  fk record;
  fk_count integer;
  deferrability_sql text := '';
  validation_sql text := '';
begin
  select attnum::smallint
    into actor_attnum
    from pg_attribute
   where attrelid = audit_table
     and attname = 'actor_id'
     and attnum > 0
     and not attisdropped;

  select attnum::smallint
    into auth_id_attnum
    from pg_attribute
   where attrelid = 'auth.users'::regclass
     and attname = 'id'
     and attnum > 0
     and not attisdropped;

  select count(*)
    into fk_count
    from pg_constraint as c
   where c.contype = 'f'
     and c.conrelid = audit_table
     and c.confrelid = 'auth.users'::regclass
     and c.conkey = array[actor_attnum]::smallint[]
     and c.confkey = array[auth_id_attnum]::smallint[];

  if fk_count <> 1 then
    raise exception
      'Expected exactly one actor_id foreign key to auth.users(id); found %.',
      fk_count;
  end if;

  select conname, confdeltype, confupdtype, confmatchtype,
         condeferrable, condeferred, convalidated
    into fk
    from pg_constraint as c
   where c.contype = 'f'
     and c.conrelid = audit_table
     and c.confrelid = 'auth.users'::regclass
     and c.conkey = array[actor_attnum]::smallint[]
     and c.confkey = array[auth_id_attnum]::smallint[];

  if fk.confdeltype = 'n' then
    return;
  end if;

  if fk.confdeltype <> 'a'
     or fk.confupdtype <> 'a'
     or fk.confmatchtype <> 's' then
    raise exception
      'The actor_id foreign key has an unexpected delete, update, or match action; review constraint % before changing it.',
      fk.conname;
  end if;

  if fk.condeferrable then
    deferrability_sql := case
      when fk.condeferred then ' DEFERRABLE INITIALLY DEFERRED'
      else ' DEFERRABLE INITIALLY IMMEDIATE'
    end;
  end if;
  if not fk.convalidated then
    validation_sql := ' NOT VALID';
  end if;

  execute format(
    'alter table public.audit_logs drop constraint %I',
    fk.conname
  );
  execute format(
    'alter table public.audit_logs add constraint %I foreign key (actor_id) references auth.users (id) on update no action on delete set null%s%s',
    fk.conname,
    deferrability_sql,
    validation_sql
  );
end;
$actor_fk$;

create or replace function public.crm_audit_write_v1(
  p_organization_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_entity_label text,
  p_before jsonb,
  p_after jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_actor_id uuid;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_key text;
  v_before_value jsonb;
  v_after_value jsonb;
  v_changed_fields text[] := array[]::text[];
  v_details jsonb;
begin
  if p_organization_id is null or p_entity_id is null then
    raise exception 'Audit events require row-derived organization and entity IDs.';
  end if;

  if p_action is null or p_action not in ('CREATE', 'UPDATE', 'DELETE') then
    raise exception 'Unsupported audit action.';
  end if;

  if p_entity_type is null or p_entity_type not in (
    'client',
    'creator',
    'creator_client',
    'content_asset',
    'usage_right',
    'campaign',
    'campaign_asset'
  ) then
    raise exception 'Unsupported audit entity type.';
  end if;

  if (p_before is not null and jsonb_typeof(p_before) <> 'object')
     or (p_after is not null and jsonb_typeof(p_after) <> 'object') then
    raise exception 'Audit details must be JSON objects.';
  end if;

  v_actor_id := auth.uid();
  if v_actor_id is not null
     and not coalesce(public.is_org_member(p_organization_id), false) then
    raise exception 'The authenticated actor is not a member of the affected organization.';
  end if;

  if p_action = 'CREATE' then
    v_details := jsonb_build_object('after', coalesce(p_after, '{}'::jsonb));
  elsif p_action = 'DELETE' then
    v_details := jsonb_build_object('before', coalesce(p_before, '{}'::jsonb));
  else
    for v_key in
      select key
        from jsonb_object_keys(coalesce(p_before, '{}'::jsonb)) as before_keys(key)
      union
      select key
        from jsonb_object_keys(coalesce(p_after, '{}'::jsonb)) as after_keys(key)
    loop
      v_before_value := p_before -> v_key;
      v_after_value := p_after -> v_key;
      if v_before_value is distinct from v_after_value then
        v_before := v_before || jsonb_build_object(v_key, v_before_value);
        v_after := v_after || jsonb_build_object(v_key, v_after_value);
        v_changed_fields := array_append(v_changed_fields, v_key);
      end if;
    end loop;

    if cardinality(v_changed_fields) = 0 then
      return;
    end if;

    v_details := jsonb_build_object(
      'before', v_before,
      'after', v_after,
      'changed_fields', to_jsonb(v_changed_fields)
    );
  end if;

  insert into public.audit_logs (
    organization_id,
    action,
    entity_type,
    entity_id,
    entity_label,
    actor_id,
    details
  )
  values (
    p_organization_id,
    p_action,
    p_entity_type,
    p_entity_id,
    coalesce(nullif(p_entity_label, ''), p_entity_type),
    v_actor_id,
    v_details
  );
end;
$function$;

create or replace function public.crm_audit_clients_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.crm_audit_write_v1(
      old.organization_id, 'DELETE', 'client', old.id,
      coalesce(old.brand_name, 'Client ' || old.id::text),
      jsonb_build_object(
        'brand_name', old.brand_name,
        'industry', old.industry,
        'primary_market', old.primary_market
      ),
      null
    );
    return old;
  elsif tg_op = 'INSERT' then
    perform public.crm_audit_write_v1(
      new.organization_id, 'CREATE', 'client', new.id,
      coalesce(new.brand_name, 'Client ' || new.id::text),
      null,
      jsonb_build_object(
        'brand_name', new.brand_name,
        'industry', new.industry,
        'primary_market', new.primary_market
      )
    );
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'A client cannot be moved between organizations.';
  end if;
  perform public.crm_audit_write_v1(
    new.organization_id, 'UPDATE', 'client', new.id,
    coalesce(new.brand_name, 'Client ' || new.id::text),
    jsonb_build_object(
      'brand_name', old.brand_name,
      'industry', old.industry,
      'primary_market', old.primary_market
    ),
    jsonb_build_object(
      'brand_name', new.brand_name,
      'industry', new.industry,
      'primary_market', new.primary_market
    )
  );
  return new;
end;
$function$;

create or replace function public.crm_audit_creators_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.crm_audit_write_v1(
      old.organization_id, 'DELETE', 'creator', old.id,
      coalesce(old.full_name, 'Creator ' || old.id::text),
      jsonb_build_object(
        'full_name', old.full_name,
        'primary_platform', old.primary_platform,
        'country', old.country
      ),
      null
    );
    return old;
  elsif tg_op = 'INSERT' then
    perform public.crm_audit_write_v1(
      new.organization_id, 'CREATE', 'creator', new.id,
      coalesce(new.full_name, 'Creator ' || new.id::text),
      null,
      jsonb_build_object(
        'full_name', new.full_name,
        'primary_platform', new.primary_platform,
        'country', new.country
      )
    );
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'A creator cannot be moved between organizations.';
  end if;
  perform public.crm_audit_write_v1(
    new.organization_id, 'UPDATE', 'creator', new.id,
    coalesce(new.full_name, 'Creator ' || new.id::text),
    jsonb_build_object(
      'full_name', old.full_name,
      'primary_platform', old.primary_platform,
      'country', old.country
    ),
    jsonb_build_object(
      'full_name', new.full_name,
      'primary_platform', new.primary_platform,
      'country', new.country
    )
  );
  return new;
end;
$function$;

create or replace function public.crm_audit_creator_clients_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_creator_id uuid;
  v_client_id uuid;
  v_organization_id uuid;
  v_label text;
begin
  if tg_op = 'DELETE' then
    v_creator_id := old.creator_id;
    v_client_id := old.client_id;
    v_organization_id := old.organization_id;
    v_label := 'Creator ' || old.creator_id::text || ' / client ' || old.client_id::text;
    perform public.crm_audit_write_v1(
      v_organization_id, 'DELETE', 'creator_client', v_creator_id, v_label,
      jsonb_build_object('creator_id', v_creator_id, 'client_id', v_client_id),
      null
    );
    return old;
  elsif tg_op = 'INSERT' then
    v_creator_id := new.creator_id;
    v_client_id := new.client_id;
    v_organization_id := new.organization_id;
    v_label := 'Creator ' || new.creator_id::text || ' / client ' || new.client_id::text;
    perform public.crm_audit_write_v1(
      v_organization_id, 'CREATE', 'creator_client', v_creator_id, v_label,
      null,
      jsonb_build_object('creator_id', v_creator_id, 'client_id', v_client_id)
    );
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'A creator-client assignment cannot be moved between organizations.';
  end if;
  v_label := 'Creator ' || new.creator_id::text || ' / client ' || new.client_id::text;
  perform public.crm_audit_write_v1(
    new.organization_id, 'UPDATE', 'creator_client', new.creator_id, v_label,
    jsonb_build_object('creator_id', old.creator_id, 'client_id', old.client_id),
    jsonb_build_object('creator_id', new.creator_id, 'client_id', new.client_id)
  );
  return new;
end;
$function$;

create or replace function public.crm_audit_content_assets_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.crm_audit_write_v1(
      old.organization_id, 'DELETE', 'content_asset', old.id,
      coalesce(old.title, 'Content asset ' || old.id::text),
      jsonb_build_object(
        'title', old.title,
        'creator_id', old.creator_id,
        'client_id', old.client_id,
        'platform', old.platform,
        'content_type', old.content_type,
        'date_added', old.date_added,
        'duration_or_format', old.duration_or_format
      ),
      null
    );
    return old;
  elsif tg_op = 'INSERT' then
    perform public.crm_audit_write_v1(
      new.organization_id, 'CREATE', 'content_asset', new.id,
      coalesce(new.title, 'Content asset ' || new.id::text),
      null,
      jsonb_build_object(
        'title', new.title,
        'creator_id', new.creator_id,
        'client_id', new.client_id,
        'platform', new.platform,
        'content_type', new.content_type,
        'date_added', new.date_added,
        'duration_or_format', new.duration_or_format
      )
    );
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'A content asset cannot be moved between organizations.';
  end if;
  perform public.crm_audit_write_v1(
    new.organization_id, 'UPDATE', 'content_asset', new.id,
    coalesce(new.title, 'Content asset ' || new.id::text),
    jsonb_build_object(
      'title', old.title,
      'creator_id', old.creator_id,
      'client_id', old.client_id,
      'platform', old.platform,
      'content_type', old.content_type,
      'date_added', old.date_added,
      'duration_or_format', old.duration_or_format
    ),
    jsonb_build_object(
      'title', new.title,
      'creator_id', new.creator_id,
      'client_id', new.client_id,
      'platform', new.platform,
      'content_type', new.content_type,
      'date_added', new.date_added,
      'duration_or_format', new.duration_or_format
    )
  );
  return new;
end;
$function$;

create or replace function public.crm_audit_usage_rights_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_before jsonb;
  v_after jsonb;
  v_label text;
begin
  if tg_op = 'DELETE' then
    v_label := coalesce(nullif(old.permission_type, ''), 'Usage right ' || old.id::text);
    v_before := jsonb_build_object(
      'creator_id', old.creator_id,
      'content_asset_id', old.content_asset_id,
      'client_id', old.client_id,
      'permission_type', old.permission_type,
      'allowed_platforms', old.allowed_platforms,
      'usage_types', old.usage_types,
      'territory', old.territory,
      'start_date', old.start_date,
      'expiration_date', old.expiration_date,
      'manual_status', old.manual_status,
      'document_id', old.document_id,
      'has_exclusivity_terms', coalesce(btrim(old.exclusivity_terms) <> '', false),
      'has_usage_restrictions', coalesce(btrim(old.usage_restrictions) <> '', false),
      'has_permission_evidence', coalesce(btrim(old.permission_evidence) <> '', false)
    );
    perform public.crm_audit_write_v1(
      old.organization_id, 'DELETE', 'usage_right', old.id, v_label, v_before, null
    );
    return old;
  elsif tg_op = 'INSERT' then
    v_label := coalesce(nullif(new.permission_type, ''), 'Usage right ' || new.id::text);
    v_after := jsonb_build_object(
      'creator_id', new.creator_id,
      'content_asset_id', new.content_asset_id,
      'client_id', new.client_id,
      'permission_type', new.permission_type,
      'allowed_platforms', new.allowed_platforms,
      'usage_types', new.usage_types,
      'territory', new.territory,
      'start_date', new.start_date,
      'expiration_date', new.expiration_date,
      'manual_status', new.manual_status,
      'document_id', new.document_id,
      'has_exclusivity_terms', coalesce(btrim(new.exclusivity_terms) <> '', false),
      'has_usage_restrictions', coalesce(btrim(new.usage_restrictions) <> '', false),
      'has_permission_evidence', coalesce(btrim(new.permission_evidence) <> '', false)
    );
    perform public.crm_audit_write_v1(
      new.organization_id, 'CREATE', 'usage_right', new.id, v_label, null, v_after
    );
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'A usage-right record cannot be moved between organizations.';
  end if;
  v_label := coalesce(nullif(new.permission_type, ''), 'Usage right ' || new.id::text);
  v_before := jsonb_build_object(
    'creator_id', old.creator_id,
    'content_asset_id', old.content_asset_id,
    'client_id', old.client_id,
    'permission_type', old.permission_type,
    'allowed_platforms', old.allowed_platforms,
    'usage_types', old.usage_types,
    'territory', old.territory,
    'start_date', old.start_date,
    'expiration_date', old.expiration_date,
    'manual_status', old.manual_status,
    'document_id', old.document_id,
    'has_exclusivity_terms', coalesce(btrim(old.exclusivity_terms) <> '', false),
    'has_usage_restrictions', coalesce(btrim(old.usage_restrictions) <> '', false),
    'has_permission_evidence', coalesce(btrim(old.permission_evidence) <> '', false)
  );
  v_after := jsonb_build_object(
    'creator_id', new.creator_id,
    'content_asset_id', new.content_asset_id,
    'client_id', new.client_id,
    'permission_type', new.permission_type,
    'allowed_platforms', new.allowed_platforms,
    'usage_types', new.usage_types,
    'territory', new.territory,
    'start_date', new.start_date,
    'expiration_date', new.expiration_date,
    'manual_status', new.manual_status,
    'document_id', new.document_id,
    'has_exclusivity_terms', coalesce(btrim(new.exclusivity_terms) <> '', false),
    'has_usage_restrictions', coalesce(btrim(new.usage_restrictions) <> '', false),
    'has_permission_evidence', coalesce(btrim(new.permission_evidence) <> '', false)
  );
  perform public.crm_audit_write_v1(
    new.organization_id, 'UPDATE', 'usage_right', new.id, v_label, v_before, v_after
  );
  return new;
end;
$function$;

create or replace function public.crm_audit_campaigns_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.crm_audit_write_v1(
      old.organization_id, 'DELETE', 'campaign', old.id,
      coalesce(old.name, 'Campaign ' || old.id::text),
      jsonb_build_object(
        'name', old.name,
        'client_id', old.client_id,
        'start_date', old.start_date,
        'end_date', old.end_date,
        'intended_platforms', old.intended_platforms,
        'intended_usage_types', old.intended_usage_types,
        'target_territory', old.target_territory,
        'status', old.status
      ),
      null
    );
    return old;
  elsif tg_op = 'INSERT' then
    perform public.crm_audit_write_v1(
      new.organization_id, 'CREATE', 'campaign', new.id,
      coalesce(new.name, 'Campaign ' || new.id::text),
      null,
      jsonb_build_object(
        'name', new.name,
        'client_id', new.client_id,
        'start_date', new.start_date,
        'end_date', new.end_date,
        'intended_platforms', new.intended_platforms,
        'intended_usage_types', new.intended_usage_types,
        'target_territory', new.target_territory,
        'status', new.status
      )
    );
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'A campaign cannot be moved between organizations.';
  end if;
  perform public.crm_audit_write_v1(
    new.organization_id, 'UPDATE', 'campaign', new.id,
    coalesce(new.name, 'Campaign ' || new.id::text),
    jsonb_build_object(
      'name', old.name,
      'client_id', old.client_id,
      'start_date', old.start_date,
      'end_date', old.end_date,
      'intended_platforms', old.intended_platforms,
      'intended_usage_types', old.intended_usage_types,
      'target_territory', old.target_territory,
      'status', old.status
    ),
    jsonb_build_object(
      'name', new.name,
      'client_id', new.client_id,
      'start_date', new.start_date,
      'end_date', new.end_date,
      'intended_platforms', new.intended_platforms,
      'intended_usage_types', new.intended_usage_types,
      'target_territory', new.target_territory,
      'status', new.status
    )
  );
  return new;
end;
$function$;

create or replace function public.crm_audit_campaign_assets_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_label text;
begin
  if tg_op = 'DELETE' then
    v_label := 'Campaign ' || old.campaign_id::text || ' / asset ' || old.content_asset_id::text;
    perform public.crm_audit_write_v1(
      old.organization_id, 'DELETE', 'campaign_asset', old.content_asset_id, v_label,
      jsonb_build_object(
        'campaign_id', old.campaign_id,
        'content_asset_id', old.content_asset_id
      ),
      null
    );
    return old;
  elsif tg_op = 'INSERT' then
    v_label := 'Campaign ' || new.campaign_id::text || ' / asset ' || new.content_asset_id::text;
    perform public.crm_audit_write_v1(
      new.organization_id, 'CREATE', 'campaign_asset', new.content_asset_id, v_label,
      null,
      jsonb_build_object(
        'campaign_id', new.campaign_id,
        'content_asset_id', new.content_asset_id
      )
    );
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id then
    raise exception 'A campaign-asset assignment cannot be moved between organizations.';
  end if;
  v_label := 'Campaign ' || new.campaign_id::text || ' / asset ' || new.content_asset_id::text;
  perform public.crm_audit_write_v1(
    new.organization_id, 'UPDATE', 'campaign_asset', new.content_asset_id, v_label,
    jsonb_build_object(
      'campaign_id', old.campaign_id,
      'content_asset_id', old.content_asset_id
    ),
    jsonb_build_object(
      'campaign_id', new.campaign_id,
      'content_asset_id', new.content_asset_id
    )
  );
  return new;
end;
$function$;

do $function_owners$
declare
  audit_owner name;
  function_spec record;
begin
  select pg_get_userbyid(relowner)::name
    into audit_owner
    from pg_class
   where oid = 'public.audit_logs'::regclass;

  for function_spec in
    select *
    from (values
      ('crm_audit_write_v1', 'uuid, text, text, uuid, text, jsonb, jsonb'),
      ('crm_audit_clients_v1', ''),
      ('crm_audit_creators_v1', ''),
      ('crm_audit_creator_clients_v1', ''),
      ('crm_audit_content_assets_v1', ''),
      ('crm_audit_usage_rights_v1', ''),
      ('crm_audit_campaigns_v1', ''),
      ('crm_audit_campaign_assets_v1', '')
    ) as functions(function_name, argument_types)
  loop
    execute format(
      'alter function public.%I(%s) owner to %I',
      function_spec.function_name,
      function_spec.argument_types,
      audit_owner
    );
  end loop;
end;
$function_owners$;

do $triggers$
declare
  trigger_spec record;
  existing_trigger record;
  trigger_count integer;
  trigger_function oid;
begin
  for trigger_spec in
    select *
    from (values
      ('clients', 'crm_audit_clients_v1', 'crm_audit_clients_v1'),
      ('creators', 'crm_audit_creators_v1', 'crm_audit_creators_v1'),
      ('creator_clients', 'crm_audit_creator_clients_v1', 'crm_audit_creator_clients_v1'),
      ('content_assets', 'crm_audit_content_assets_v1', 'crm_audit_content_assets_v1'),
      ('usage_rights', 'crm_audit_usage_rights_v1', 'crm_audit_usage_rights_v1'),
      ('campaigns', 'crm_audit_campaigns_v1', 'crm_audit_campaigns_v1'),
      ('campaign_assets', 'crm_audit_campaign_assets_v1', 'crm_audit_campaign_assets_v1')
    ) as expected(table_name, trigger_name, function_name)
  loop
    trigger_function := to_regprocedure(
      format('public.%I()', trigger_spec.function_name)
    );

    select count(*)
      into trigger_count
      from pg_trigger as t
     where t.tgrelid = to_regclass(format('%I.%I', 'public', trigger_spec.table_name))
       and t.tgname = trigger_spec.trigger_name
       and not t.tgisinternal;

    if trigger_count > 1 then
      raise exception
        'Found multiple triggers named % on public.%.',
        trigger_spec.trigger_name,
        trigger_spec.table_name;
    elsif trigger_count = 1 then
      select t.tgfoid, t.tgtype, t.tgenabled
        into existing_trigger
        from pg_trigger as t
       where t.tgrelid = to_regclass(format('%I.%I', 'public', trigger_spec.table_name))
         and t.tgname = trigger_spec.trigger_name
         and not t.tgisinternal;

      if existing_trigger.tgfoid <> trigger_function
         or existing_trigger.tgtype <> 29
         or existing_trigger.tgenabled <> 'O' then
        raise exception
          'Existing trigger public.%.% has an unexpected function or configuration.',
          trigger_spec.table_name,
          trigger_spec.trigger_name;
      end if;
    else
      execute format(
        'create trigger %I after insert or update or delete on public.%I for each row execute function public.%I()',
        trigger_spec.trigger_name,
        trigger_spec.table_name,
        trigger_spec.function_name
      );
    end if;
  end loop;
end;
$triggers$;

do $business_table_privileges$
declare
  source_table text;
  source_relation regclass;
  source_column record;
  role_spec record;
  table_privilege text;
  column_privilege text;
  column_list text;
  service_table_snapshot jsonb;
  service_column_snapshot jsonb;
  authenticated_column_snapshot jsonb;
  service_table_after jsonb;
  service_column_after jsonb;
  authenticated_column_after jsonb;
  postgres_table_snapshot jsonb;
  postgres_column_snapshot jsonb;
  postgres_table_after jsonb;
  postgres_column_after jsonb;
begin
  if not exists (
    select 1
      from pg_roles
     where rolname = 'postgres'
  ) then
    raise exception 'Expected the postgres role for inherited-privilege verification.';
  end if;

  for source_table in
    select table_name
      from (values
        ('clients'),
        ('creators'),
        ('creator_clients'),
        ('content_assets'),
        ('usage_rights'),
        ('campaigns'),
        ('campaign_assets')
      ) as audited_tables(table_name)
  loop
    source_relation := to_regclass(format('public.%I', source_table));
    if source_relation is null then
      raise exception
        'Expected public.% to exist before securing its audit privileges.',
        source_table;
    end if;

    select jsonb_object_agg(
      privilege.privilege_name,
      has_table_privilege('service_role', source_relation::oid, privilege.privilege_name)
    )
      into service_table_snapshot
      from unnest(array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'MAINTAIN',
        'REFERENCES',
        'TRIGGER'
      ]) as privilege(privilege_name);

    select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
      into service_column_snapshot
      from (
        select
          attribute.attname::text as column_name,
          jsonb_object_agg(
            privilege.privilege_name,
            has_column_privilege(
              'service_role',
              source_relation::oid,
              attribute.attname,
              privilege.privilege_name
            )
          ) as privileges
        from pg_attribute as attribute
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
          as privilege(privilege_name)
        where attribute.attrelid = source_relation
          and attribute.attnum > 0
          and not attribute.attisdropped
        group by attribute.attname
      ) as column_privileges;

    select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
      into authenticated_column_snapshot
      from (
        select
          attribute.attname::text as column_name,
          jsonb_object_agg(
            privilege.privilege_name,
            has_column_privilege(
              'authenticated',
              source_relation::oid,
              attribute.attname,
              privilege.privilege_name
            )
          ) as privileges
        from pg_attribute as attribute
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE'])
          as privilege(privilege_name)
        where attribute.attrelid = source_relation
          and attribute.attnum > 0
          and not attribute.attisdropped
        group by attribute.attname
      ) as column_privileges;

    select jsonb_object_agg(
      privilege.privilege_name,
      has_table_privilege('postgres', source_relation::oid, privilege.privilege_name)
    )
      into postgres_table_snapshot
      from unnest(array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'MAINTAIN',
        'REFERENCES',
        'TRIGGER'
      ]) as privilege(privilege_name);

    select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
      into postgres_column_snapshot
      from (
        select
          attribute.attname::text as column_name,
          jsonb_object_agg(
            privilege.privilege_name,
            has_column_privilege(
              'postgres',
              source_relation::oid,
              attribute.attname,
              privilege.privilege_name
            )
          ) as privileges
        from pg_attribute as attribute
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
          as privilege(privilege_name)
        where attribute.attrelid = source_relation
          and attribute.attnum > 0
          and not attribute.attisdropped
        group by attribute.attname
      ) as column_privileges;

    -- Snapshot service_role access and authenticated CRUD before PUBLIC grants
    -- are removed. Direct grants preserve effective rights previously inherited
    -- through PUBLIC or role membership.
    foreach table_privilege in array array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'MAINTAIN',
      'REFERENCES',
      'TRIGGER'
    ]
    loop
      if has_table_privilege('service_role', source_relation::oid, table_privilege) then
        execute format(
          'grant %s on table public.%I to service_role',
          table_privilege,
          source_table
        );
      end if;

      if table_privilege in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
         and has_table_privilege('authenticated', source_relation::oid, table_privilege) then
        execute format(
          'grant %s on table public.%I to authenticated',
          table_privilege,
          source_table
        );
      end if;
    end loop;

    for source_column in
      select attname
        from pg_attribute
       where attrelid = source_relation
         and attnum > 0
         and not attisdropped
    loop
      foreach column_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
      loop
        if has_column_privilege(
          'service_role',
          source_relation::oid,
          source_column.attname,
          column_privilege
        ) and not has_table_privilege(
          'service_role',
          source_relation::oid,
          column_privilege
        ) then
          execute format(
            'grant %s (%I) on table public.%I to service_role',
            column_privilege,
            source_column.attname,
            source_table
          );
        end if;

        if column_privilege in ('SELECT', 'INSERT', 'UPDATE')
           and has_column_privilege(
             'authenticated',
             source_relation::oid,
             source_column.attname,
             column_privilege
           )
           and not has_table_privilege(
             'authenticated',
             source_relation::oid,
             column_privilege
           ) then
          execute format(
            'grant %s (%I) on table public.%I to authenticated',
            column_privilege,
            source_column.attname,
            source_table
          );
        end if;
      end loop;
    end loop;

    select string_agg(format('%I', attname), ', ' order by attnum)
      into column_list
      from pg_attribute
     where attrelid = source_relation
       and attnum > 0
       and not attisdropped;

    execute format(
      'revoke all privileges (%s) on table public.%I from public, anon',
      column_list,
      source_table
    );
    execute format(
      'revoke all privileges on table public.%I from public, anon',
      source_table
    );
    execute format(
      'revoke truncate on table public.%I from authenticated',
      source_table
    );
    execute format(
      'revoke maintain on table public.%I from authenticated',
      source_table
    );
    execute format(
      'revoke references, trigger on table public.%I from authenticated',
      source_table
    );
    execute format(
      'revoke references (%s) on table public.%I from authenticated',
      column_list,
      source_table
    );

    -- PUBLIC is represented by ACL grantee OID 0; anon's has_* checks below
    -- include privileges inherited through PUBLIC and role memberships.
    if exists (
      select 1
        from pg_class as relation
        cross join lateral aclexplode(
          coalesce(relation.relacl, acldefault('r', relation.relowner))
        ) as acl
       where relation.oid = source_relation
         and acl.grantee = 0
    ) then
      raise exception
        'PUBLIC retains a direct table-level privilege on public.% after revocation.',
        source_table;
    end if;

    if exists (
      select 1
        from pg_attribute as attribute
        cross join lateral aclexplode(attribute.attacl) as acl
       where attribute.attrelid = source_relation
         and attribute.attnum > 0
         and not attribute.attisdropped
         and acl.grantee = 0
    ) then
      raise exception
        'PUBLIC retains a direct column-level privilege on public.% after revocation.',
        source_table;
    end if;

    foreach table_privilege in array array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'MAINTAIN',
      'REFERENCES',
      'TRIGGER'
    ]
    loop
      if has_table_privilege('anon', source_relation::oid, table_privilege) then
        raise exception
          'anon retains effective % privilege on public.% after revocation; inspect inherited role grants.',
          table_privilege,
          source_table;
      end if;
    end loop;

    for source_column in
      select attname
        from pg_attribute
       where attrelid = source_relation
         and attnum > 0
         and not attisdropped
    loop
      foreach column_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
      loop
        if has_column_privilege(
          'anon',
          source_relation::oid,
          source_column.attname,
          column_privilege
        ) then
          raise exception
            'anon retains effective % privilege on public.%.% after revocation; inspect inherited role grants.',
            column_privilege,
            source_table,
            source_column.attname;
        end if;
      end loop;
    end loop;

    if has_table_privilege('authenticated', source_relation::oid, 'TRUNCATE') then
      raise exception
        'authenticated retains effective TRUNCATE on public.%; inspect inherited role grants.',
        source_table;
    end if;

    if has_table_privilege('authenticated', source_relation::oid, 'MAINTAIN') then
      raise exception
        'authenticated retains effective MAINTAIN on public.%; inspect inherited role grants.',
        source_table;
    end if;

    foreach table_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE']
    loop
      if not has_table_privilege('authenticated', source_relation::oid, table_privilege) then
        raise exception
          'authenticated lost effective % privilege on public.% while removing PUBLIC grants.',
          table_privilege,
          source_table;
      end if;
    end loop;

    foreach table_privilege in array array['REFERENCES', 'TRIGGER']
    loop
      if has_table_privilege('authenticated', source_relation::oid, table_privilege) then
        raise exception
          'authenticated retains effective % privilege on public.%; inspect direct or inherited grants.',
          table_privilege,
          source_table;
      end if;
    end loop;

    for source_column in
      select attname
        from pg_attribute
       where attrelid = source_relation
         and attnum > 0
         and not attisdropped
    loop
      if has_column_privilege(
        'authenticated',
        source_relation::oid,
        source_column.attname,
        'REFERENCES'
      ) then
        raise exception
          'authenticated retains effective REFERENCES on public.%.%; inspect direct or inherited grants.',
          source_table,
          source_column.attname;
      end if;
    end loop;

    select jsonb_object_agg(
      privilege.privilege_name,
      has_table_privilege('service_role', source_relation::oid, privilege.privilege_name)
    )
      into service_table_after
      from unnest(array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'MAINTAIN',
        'REFERENCES',
        'TRIGGER'
      ]) as privilege(privilege_name);

    select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
      into service_column_after
      from (
        select
          attribute.attname::text as column_name,
          jsonb_object_agg(
            privilege.privilege_name,
            has_column_privilege(
              'service_role',
              source_relation::oid,
              attribute.attname,
              privilege.privilege_name
            )
          ) as privileges
        from pg_attribute as attribute
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
          as privilege(privilege_name)
        where attribute.attrelid = source_relation
          and attribute.attnum > 0
          and not attribute.attisdropped
        group by attribute.attname
      ) as column_privileges;

    select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
      into authenticated_column_after
      from (
        select
          attribute.attname::text as column_name,
          jsonb_object_agg(
            privilege.privilege_name,
            has_column_privilege(
              'authenticated',
              source_relation::oid,
              attribute.attname,
              privilege.privilege_name
            )
          ) as privileges
        from pg_attribute as attribute
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE'])
          as privilege(privilege_name)
        where attribute.attrelid = source_relation
          and attribute.attnum > 0
          and not attribute.attisdropped
        group by attribute.attname
      ) as column_privileges;

    select jsonb_object_agg(
      privilege.privilege_name,
      has_table_privilege('postgres', source_relation::oid, privilege.privilege_name)
    )
      into postgres_table_after
      from unnest(array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'MAINTAIN',
        'REFERENCES',
        'TRIGGER'
      ]) as privilege(privilege_name);

    select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
      into postgres_column_after
      from (
        select
          attribute.attname::text as column_name,
          jsonb_object_agg(
            privilege.privilege_name,
            has_column_privilege(
              'postgres',
              source_relation::oid,
              attribute.attname,
              privilege.privilege_name
            )
          ) as privileges
        from pg_attribute as attribute
        cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
          as privilege(privilege_name)
        where attribute.attrelid = source_relation
          and attribute.attnum > 0
          and not attribute.attisdropped
        group by attribute.attname
      ) as column_privileges;

    if service_table_after is distinct from service_table_snapshot then
      raise exception
        'service_role table privileges changed on public.% during privilege hardening.',
        source_table;
    end if;
    if service_column_after is distinct from service_column_snapshot then
      raise exception
        'service_role column privileges changed on public.% during privilege hardening.',
        source_table;
    end if;
    if authenticated_column_after is distinct from authenticated_column_snapshot then
      raise exception
        'authenticated column-level CRUD changed on public.% during privilege hardening.',
        source_table;
    end if;
    if postgres_table_after is distinct from postgres_table_snapshot then
      raise exception
        'postgres table privileges changed on public.% during service_role privilege hardening.',
        source_table;
    end if;
    if postgres_column_after is distinct from postgres_column_snapshot then
      raise exception
        'postgres column privileges changed on public.% during service_role privilege hardening.',
        source_table;
    end if;
  end loop;
end;
$business_table_privileges$;

do $function_acl$
declare
  audit_owner name;
  function_spec record;
  role_spec record;
  function_signature text;
begin
  select pg_get_userbyid(relowner)::name
    into audit_owner
    from pg_class
   where oid = 'public.audit_logs'::regclass;

  for function_spec in
    select *
      from (values
        ('crm_audit_write_v1', 'uuid, text, text, uuid, text, jsonb, jsonb'),
        ('crm_audit_clients_v1', ''),
        ('crm_audit_creators_v1', ''),
        ('crm_audit_creator_clients_v1', ''),
        ('crm_audit_content_assets_v1', ''),
        ('crm_audit_usage_rights_v1', ''),
        ('crm_audit_campaigns_v1', ''),
        ('crm_audit_campaign_assets_v1', '')
      ) as exact_functions(function_name, argument_types)
  loop
    function_signature := format(
      'public.%I(%s)',
      function_spec.function_name,
      function_spec.argument_types
    );
    if to_regprocedure(function_signature) is null then
      raise exception 'An expected audit function is missing before ACL hardening.';
    end if;
    execute format('revoke all on function %s from public', function_signature);

    for role_spec in
      select rolname
        from pg_roles
       where rolname <> audit_owner
    loop
      execute format(
        'revoke all on function %s from %I',
        function_signature,
        role_spec.rolname
      );
    end loop;
  end loop;
end;
$function_acl$;

do $audit_policy$
declare
  existing_policy record;
  policy_count integer;
  normalized_qual text;
begin
  select count(*)
    into policy_count
    from pg_policies
   where schemaname = 'public'
     and tablename = 'audit_logs';

  if policy_count <> 1 then
    raise exception
      'Expected exactly one policy on public.audit_logs while finalizing; found %.',
      policy_count;
  end if;

  select policyname, permissive, roles, cmd, qual, with_check
    into existing_policy
    from pg_policies
   where schemaname = 'public'
     and tablename = 'audit_logs';

  normalized_qual := lower(regexp_replace(
    coalesce(existing_policy.qual, ''),
    '[[:space:]()]',
    '',
    'g'
  ));

  if existing_policy.policyname = 'Organization members can access audit logs'
     and existing_policy.permissive = 'PERMISSIVE'
     and existing_policy.cmd = 'SELECT'
     and array_length(existing_policy.roles, 1) = 1
     and existing_policy.roles[1] = 'authenticated'::name
     and normalized_qual in (
       'is_org_memberorganization_id',
       'public.is_org_memberorganization_id'
     )
     and existing_policy.with_check is null then
    null;
  elsif existing_policy.policyname = 'Organization members can access audit logs'
        and existing_policy.permissive = 'PERMISSIVE'
        and existing_policy.cmd = 'ALL'
        and normalized_qual in (
          'is_org_memberorganization_id',
          'public.is_org_memberorganization_id'
        )
        and regexp_replace(
          lower(coalesce(existing_policy.with_check, '')),
          '[[:space:]()]',
          '',
          'g'
        ) in (
          'is_org_memberorganization_id',
          'public.is_org_memberorganization_id'
        ) then
    execute 'drop policy "Organization members can access audit logs" on public.audit_logs';
    execute
      'create policy "Organization members can access audit logs"
       on public.audit_logs as permissive
       for select to authenticated
       using (public.is_org_member(organization_id))';
  else
    raise exception
      'The audit_logs policy changed after preflight or has an unexpected definition; refusing to overwrite it.';
  end if;
end;
$audit_policy$;

do $audit_grants$
declare
  table_privilege text;
  column_privilege text;
  audit_column record;
  role_spec record;
  audit_owner name;
  column_list text;
  source_relation oid := 'public.audit_logs'::regclass;
  service_table_snapshot jsonb;
  service_column_snapshot jsonb;
  service_table_after jsonb;
  service_column_after jsonb;
  postgres_table_snapshot jsonb;
  postgres_column_snapshot jsonb;
  postgres_table_after jsonb;
  postgres_column_after jsonb;
begin
  select pg_get_userbyid(relowner)::name
    into audit_owner
    from pg_class
   where oid = source_relation;

  -- Preserve service_role's effective table and column privileges before
  -- removing grants from all other non-owner roles.
  select jsonb_object_agg(
    privilege.privilege_name,
    has_table_privilege('service_role', source_relation, privilege.privilege_name)
  )
    into service_table_snapshot
    from unnest(array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'MAINTAIN',
      'REFERENCES',
      'TRIGGER'
    ]) as privilege(privilege_name);

  select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
    into service_column_snapshot
    from (
      select
        attribute.attname::text as column_name,
        jsonb_object_agg(
          privilege.privilege_name,
          has_column_privilege(
            'service_role',
            source_relation,
            attribute.attname,
            privilege.privilege_name
          )
        ) as privileges
      from pg_attribute as attribute
      cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
        as privilege(privilege_name)
      where attribute.attrelid = source_relation
        and attribute.attnum > 0
        and not attribute.attisdropped
      group by attribute.attname
    ) as column_privileges;

  select jsonb_object_agg(
    privilege.privilege_name,
    has_table_privilege('postgres', source_relation, privilege.privilege_name)
  )
    into postgres_table_snapshot
    from unnest(array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'MAINTAIN',
      'REFERENCES',
      'TRIGGER'
    ]) as privilege(privilege_name);

  select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
    into postgres_column_snapshot
    from (
      select
        attribute.attname::text as column_name,
        jsonb_object_agg(
          privilege.privilege_name,
          has_column_privilege(
            'postgres',
            source_relation,
            attribute.attname,
            privilege.privilege_name
          )
        ) as privileges
      from pg_attribute as attribute
      cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
        as privilege(privilege_name)
      where attribute.attrelid = source_relation
        and attribute.attnum > 0
        and not attribute.attisdropped
      group by attribute.attname
    ) as column_privileges;

  for audit_column in
    select attname
      from pg_attribute
     where attrelid = source_relation
       and attnum > 0
       and not attisdropped
  loop
    foreach column_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
    loop
      if has_column_privilege(
        'service_role',
        source_relation,
        audit_column.attname,
        column_privilege
      ) then
        execute format(
          'grant %s (%I) on table public.audit_logs to service_role',
          column_privilege,
          audit_column.attname
        );
      end if;
    end loop;
  end loop;

  foreach table_privilege in array array[
    'SELECT',
    'INSERT',
    'UPDATE',
    'DELETE',
    'TRUNCATE',
    'MAINTAIN',
    'REFERENCES',
    'TRIGGER'
  ]
  loop
    if has_table_privilege('service_role', source_relation, table_privilege) then
      execute format(
        'grant %s on table public.audit_logs to service_role',
        table_privilege
      );
    end if;
  end loop;

  select string_agg(format('%I', attname), ', ' order by attnum)
    into column_list
    from pg_attribute
   where attrelid = source_relation
     and attnum > 0
     and not attisdropped;

  execute format(
    'revoke all privileges (%s) on table public.audit_logs from public',
    column_list
  );
  execute 'revoke all privileges on table public.audit_logs from public';

  for role_spec in
    select rolname
      from pg_roles
     where rolname <> audit_owner
       and rolname <> 'service_role'
  loop
    execute format(
      'revoke all privileges (%s) on table public.audit_logs from %I',
      column_list,
      role_spec.rolname
    );
    execute format(
      'revoke all privileges on table public.audit_logs from %I',
      role_spec.rolname
    );
  end loop;

  execute
    'grant select on table public.audit_logs to authenticated';

  foreach table_privilege in array array[
    'SELECT',
    'INSERT',
    'UPDATE',
    'DELETE',
    'TRUNCATE',
    'MAINTAIN',
    'REFERENCES',
    'TRIGGER'
  ]
  loop
    if has_table_privilege('anon', source_relation, table_privilege) then
      raise exception
        'anon retains effective % privilege on public.audit_logs.',
        table_privilege;
    end if;

    if table_privilege <> 'SELECT'
       and has_table_privilege('authenticated', source_relation, table_privilege) then
      raise exception
        'authenticated retains effective % privilege on public.audit_logs.',
        table_privilege;
    end if;
  end loop;

  if not has_table_privilege('authenticated', source_relation, 'SELECT') then
    raise exception 'authenticated lost effective SELECT on public.audit_logs.';
  end if;

  for audit_column in
    select attname
      from pg_attribute
     where attrelid = source_relation
       and attnum > 0
       and not attisdropped
  loop
    foreach column_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
    loop
      if has_column_privilege('anon', source_relation, audit_column.attname, column_privilege) then
        raise exception
          'anon retains effective column % privilege on public.audit_logs.%.',
          column_privilege,
          audit_column.attname;
      end if;

      if column_privilege <> 'SELECT'
         and has_column_privilege(
           'authenticated',
           source_relation,
           audit_column.attname,
           column_privilege
         ) then
        raise exception
          'authenticated retains effective column % privilege on public.audit_logs.%.',
          column_privilege,
          audit_column.attname;
      end if;
    end loop;
  end loop;

  if exists (
    select 1
      from pg_class as relation
      cross join lateral aclexplode(
        coalesce(relation.relacl, acldefault('r', relation.relowner))
      ) as acl
     where relation.oid = source_relation
       and acl.grantee = 0
  ) or exists (
    select 1
      from pg_attribute as attribute
      cross join lateral aclexplode(attribute.attacl) as acl
     where attribute.attrelid = source_relation
       and attribute.attnum > 0
       and not attribute.attisdropped
       and acl.grantee = 0
  ) then
    raise exception 'PUBLIC retains a direct table or column grant on public.audit_logs.';
  end if;

  -- postgres and service_role are checked against snapshots; superusers
  -- necessarily retain effective access independent of table ACLs.
  for role_spec in
    select rolname
      from pg_roles
     where rolname <> audit_owner
       and rolname not in ('service_role', 'authenticated', 'anon', 'postgres')
       and not rolsuper
  loop
    foreach table_privilege in array array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'MAINTAIN',
      'REFERENCES',
      'TRIGGER'
    ]
    loop
      if has_table_privilege(role_spec.rolname, source_relation, table_privilege) then
        raise exception
          'Unexpected role % retains effective % privilege on public.audit_logs.',
          role_spec.rolname,
          table_privilege;
      end if;
    end loop;

    for audit_column in
      select attname
        from pg_attribute
       where attrelid = source_relation
         and attnum > 0
         and not attisdropped
    loop
      foreach column_privilege in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
      loop
        if has_column_privilege(
          role_spec.rolname,
          source_relation,
          audit_column.attname,
          column_privilege
        ) then
          raise exception
            'Unexpected role % retains effective column % privilege on public.audit_logs.%.',
            role_spec.rolname,
            column_privilege,
            audit_column.attname;
        end if;
      end loop;
    end loop;
  end loop;

  select jsonb_object_agg(
    privilege.privilege_name,
    has_table_privilege('service_role', source_relation, privilege.privilege_name)
  )
    into service_table_after
    from unnest(array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'MAINTAIN',
      'REFERENCES',
      'TRIGGER'
    ]) as privilege(privilege_name);

  select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
    into service_column_after
    from (
      select
        attribute.attname::text as column_name,
        jsonb_object_agg(
          privilege.privilege_name,
          has_column_privilege(
            'service_role',
            source_relation,
            attribute.attname,
            privilege.privilege_name
          )
        ) as privileges
      from pg_attribute as attribute
      cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
        as privilege(privilege_name)
      where attribute.attrelid = source_relation
        and attribute.attnum > 0
        and not attribute.attisdropped
      group by attribute.attname
    ) as column_privileges;

  select jsonb_object_agg(
    privilege.privilege_name,
    has_table_privilege('postgres', source_relation, privilege.privilege_name)
  )
    into postgres_table_after
    from unnest(array[
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'MAINTAIN',
      'REFERENCES',
      'TRIGGER'
    ]) as privilege(privilege_name);

  select coalesce(jsonb_object_agg(column_privileges.column_name, column_privileges.privileges), '{}'::jsonb)
    into postgres_column_after
    from (
      select
        attribute.attname::text as column_name,
        jsonb_object_agg(
          privilege.privilege_name,
          has_column_privilege(
            'postgres',
            source_relation,
            attribute.attname,
            privilege.privilege_name
          )
        ) as privileges
      from pg_attribute as attribute
      cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'])
        as privilege(privilege_name)
      where attribute.attrelid = source_relation
        and attribute.attnum > 0
        and not attribute.attisdropped
      group by attribute.attname
    ) as column_privileges;

  if service_table_after is distinct from service_table_snapshot
     or service_column_after is distinct from service_column_snapshot then
    raise exception
      'service_role effective privileges changed on public.audit_logs during hardening.';
  end if;

  if postgres_table_after is distinct from postgres_table_snapshot
     or postgres_column_after is distinct from postgres_column_snapshot then
    raise exception
      'postgres effective privileges changed on public.audit_logs during service_role privilege preservation.';
  end if;
end;
$audit_grants$;

do $audit_index$
declare
  audit_table oid := 'public.audit_logs'::regclass;
  equivalent_index_count integer;
  named_relation oid;
  named_relation_kind "char";
begin
  select c.oid, c.relkind
    into named_relation, named_relation_kind
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = 'audit_logs_organization_created_at_idx';

  select count(*)
    into equivalent_index_count
    from pg_index as i
    join pg_class as index_relation
      on index_relation.oid = i.indexrelid
    join pg_am as access_method
      on access_method.oid = index_relation.relam
   where i.indrelid = audit_table
     and i.indisvalid
     and i.indisready
     and not i.indisunique
     and not i.indisprimary
     and i.indpred is null
     and i.indexprs is null
     and i.indnkeyatts = 2
     and i.indnatts = 2
     and access_method.amname = 'btree'
     and pg_get_indexdef(i.indexrelid, 1, true) = 'organization_id'
     and pg_get_indexdef(i.indexrelid, 2, true) = 'created_at DESC';

  if equivalent_index_count > 1 then
    raise exception
      'Multiple equivalent organization/timestamp indexes already exist on public.audit_logs; review them before applying this migration.';
  end if;

  if named_relation is not null then
    if named_relation_kind <> 'i'
       or not exists (
         select 1
           from pg_index as i
           join pg_class as index_relation
             on index_relation.oid = i.indexrelid
           join pg_am as access_method
             on access_method.oid = index_relation.relam
          where i.indexrelid = named_relation
            and i.indrelid = audit_table
            and i.indisvalid
            and i.indisready
            and not i.indisunique
            and not i.indisprimary
            and i.indpred is null
            and i.indexprs is null
            and i.indnkeyatts = 2
            and i.indnatts = 2
            and access_method.amname = 'btree'
            and pg_get_indexdef(i.indexrelid, 1, true) = 'organization_id'
            and pg_get_indexdef(i.indexrelid, 2, true) = 'created_at DESC'
       ) then
      raise exception
        'public.audit_logs_organization_created_at_idx exists but is not the expected index.';
    end if;
  elsif equivalent_index_count = 0 then
    execute
      'create index audit_logs_organization_created_at_idx
       on public.audit_logs (organization_id, created_at desc)';
  end if;
end;
$audit_index$;

-- Read-only verification queries; these are comments and are not executed
-- by the migration. Run them manually after review/application.
--
-- RLS flags and audit policy:
-- select c.relrowsecurity, c.relforcerowsecurity
--   from pg_class c
--   join pg_namespace n on n.oid = c.relnamespace
--  where n.nspname = 'public' and c.relname = 'audit_logs';
-- select policyname, permissive, roles, cmd, qual, with_check
--   from pg_policies
--  where schemaname = 'public' and tablename = 'audit_logs';
--
-- Direct table ACL entries, including PUBLIC (grantee OID 0):
-- select case when acl.grantee = 0 then 'PUBLIC'
--             else pg_get_userbyid(acl.grantee)
--        end as grantee,
--        acl.privilege_type, acl.is_grantable
--   from pg_class c
--   join pg_namespace n on n.oid = c.relnamespace
--   cross join lateral aclexplode(
--     coalesce(c.relacl, acldefault('r', c.relowner))
--   ) as acl
--  where n.nspname = 'public' and c.relname = 'audit_logs'
--  order by grantee, acl.privilege_type;
--
-- Column-level grants:
-- select grantee, column_name, privilege_type, is_grantable
--   from information_schema.column_privileges
--  where table_schema = 'public' and table_name = 'audit_logs'
--  order by grantee, column_name, privilege_type;
--
-- Effective table privileges for API roles:
-- select role_name,
--        has_table_privilege(role_name, 'public.audit_logs', 'SELECT') as can_select,
--        has_table_privilege(role_name, 'public.audit_logs', 'INSERT') as can_insert,
--        has_table_privilege(role_name, 'public.audit_logs', 'UPDATE') as can_update,
--        has_table_privilege(role_name, 'public.audit_logs', 'DELETE') as can_delete,
--        has_table_privilege(role_name, 'public.audit_logs', 'TRUNCATE') as can_truncate,
--        has_table_privilege(role_name, 'public.audit_logs', 'MAINTAIN') as can_maintain
--   from (values ('anon'), ('authenticated'), ('service_role')) as roles(role_name);
--
-- Audit index:
-- select indexname, indexdef
--   from pg_indexes
--  where schemaname = 'public' and tablename = 'audit_logs';
--
-- Trigger coverage and function security/owner:
-- select t.tgrelid::regclass as table_name,
--        t.tgname,
--        pg_get_triggerdef(t.oid) as trigger_definition,
--        p.proname,
--        p.prosecdef as security_definer,
--        pg_get_userbyid(p.proowner) as function_owner,
--        p.proconfig
--   from pg_trigger t
--   join pg_proc p on p.oid = t.tgfoid
--  where not t.tgisinternal
--    and t.tgname like 'crm_audit_%'
--  order by table_name, t.tgname;
--
-- Actor foreign key delete action:
-- select c.conname, c.confdeltype, c.confupdtype, c.convalidated,
--        pg_get_constraintdef(c.oid)
--   from pg_constraint c
--  where c.contype = 'f'
--    and c.conrelid = 'public.audit_logs'::regclass
--    and c.confrelid = 'auth.users'::regclass;
--
-- Recent audit records:
-- select id, organization_id, action, entity_type, entity_id,
--        entity_label, actor_id, created_at, details
--   from public.audit_logs
--  order by created_at desc
--  limit 25;
