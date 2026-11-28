do $migration$
declare
  spec record;
  policy_spec record;
  privilege_spec record;
  existing_policy record;
  table_oid oid;
  parent_table_oid oid;
  key_columns smallint[];
  parent_key_columns smallint[];
  relationship_attnum smallint;
  parent_id_attnum smallint;
  constraint_count integer;
  constraint_validated boolean;
  constraint_deferrable boolean;
  candidate_index_count integer;
  candidate_index_oid oid;
  candidate_index_name text;
  existing_fk_count integer;
  existing_fk_name text;
  existing_fk_validated boolean;
  legacy_fk_count integer;
  policy_count integer;
  normalized_qual text;
  normalized_check text;
  normalized_policy_predicate text;
  policy_predicate text;
  policy_is_original boolean;
  policy_is_strengthened boolean;
  rls_enabled boolean;
begin
  for spec in
    select *
    from (values
      ('campaigns', 'campaigns_organization_id_id_key'),
      ('content_assets', 'content_assets_organization_id_id_key'),
      ('clients', 'clients_organization_id_id_key')
    ) as required(table_name, constraint_name)
  loop
    table_oid := to_regclass(format('%I.%I', 'public', spec.table_name));
    if table_oid is null then
      raise exception 'Expected table public.% to exist.', spec.table_name;
    end if;

    select array_agg(attribute.attnum::smallint order by expected.ordinality)
      into key_columns
      from unnest(array['organization_id', 'id']::text[])
        with ordinality as expected(column_name, ordinality)
      join pg_attribute as attribute
        on attribute.attrelid = table_oid
       and attribute.attname = expected.column_name
       and attribute.attnum > 0
       and not attribute.attisdropped;

    if array_length(key_columns, 1) is distinct from 2 then
      raise exception
        'Expected public.% to contain organization_id and id columns.',
        spec.table_name;
    end if;

    select
      count(*),
      bool_and(constraint_row.convalidated),
      bool_or(constraint_row.condeferrable)
      into constraint_count, constraint_validated, constraint_deferrable
      from pg_constraint as constraint_row
     where constraint_row.conrelid = table_oid
       and constraint_row.contype in ('p', 'u')
       and constraint_row.conkey = key_columns;

    if constraint_count > 1 then
      raise exception
        'Found multiple equivalent unique constraints on public.% (organization_id, id).',
        spec.table_name;
    elsif constraint_count = 1 then
      if not constraint_validated then
        raise exception
          'The existing composite primary key or unique constraint on public.% (organization_id, id) is not validated.',
          spec.table_name;
      end if;
      if constraint_deferrable then
        raise exception
          'The existing composite primary key or unique constraint on public.% (organization_id, id) is deferrable; a non-deferrable constraint is required.',
          spec.table_name;
      end if;
      continue;
    end if;

    if exists (
      select 1
        from pg_constraint as constraint_row
       where constraint_row.conrelid = table_oid
         and constraint_row.conname = spec.constraint_name
    ) then
      raise exception
        'Constraint name % already exists on public.% with a different definition.',
        spec.constraint_name,
        spec.table_name;
    end if;

    select
      count(*),
      (array_agg(index_row.indexrelid))[1]
      into candidate_index_count, candidate_index_oid
      from pg_index as index_row
      join pg_class as index_relation
        on index_relation.oid = index_row.indexrelid
      join pg_am as access_method
        on access_method.oid = index_relation.relam
     where index_row.indrelid = table_oid
       and index_row.indisunique
       and index_row.indisvalid
       and index_row.indisready
       and index_row.indimmediate
       and index_row.indpred is null
       and index_row.indexprs is null
       and index_row.indnkeyatts = 2
       and index_row.indnatts = 2
       and access_method.amname = 'btree'
       and (
         select array_agg(index_key.attnum::smallint order by index_key.ordinality)
           from unnest(index_row.indkey)
             with ordinality as index_key(attnum, ordinality)
          where index_key.ordinality <= index_row.indnkeyatts
       ) = key_columns;

    if candidate_index_count > 1 then
      raise exception
        'Found multiple standalone unique indexes for public.% (organization_id, id); review them before applying this migration.',
        spec.table_name;
    elsif candidate_index_count = 1 then
      select index_relation.relname
        into candidate_index_name
        from pg_class as index_relation
       where index_relation.oid = candidate_index_oid;

      if to_regclass(format('%I.%I', 'public', spec.constraint_name)) is not null
         and to_regclass(format('%I.%I', 'public', spec.constraint_name))::oid
           <> candidate_index_oid then
        raise exception
          'Relation public.% already exists and conflicts with constraint name %.',
          spec.constraint_name,
          spec.constraint_name;
      end if;

      execute format(
        'alter table public.%I add constraint %I unique using index %I',
        spec.table_name,
        spec.constraint_name,
        candidate_index_name
      );
    else
      if to_regclass(format('%I.%I', 'public', spec.constraint_name)) is not null then
        raise exception
          'Relation public.% already exists and conflicts with constraint name %.',
          spec.constraint_name,
          spec.constraint_name;
      end if;

      execute format(
        'alter table public.%I add constraint %I unique (organization_id, id)',
        spec.table_name,
        spec.constraint_name
      );
    end if;
  end loop;

  for spec in
    select *
    from (values
      ('campaigns', 'campaigns_organization_client_fkey', 'client_id', 'clients', 'id'),
      ('campaign_assets', 'campaign_assets_organization_campaign_fkey', 'campaign_id', 'campaigns', 'id'),
      ('campaign_assets', 'campaign_assets_organization_content_asset_fkey', 'content_asset_id', 'content_assets', 'id')
    ) as required(child_table, constraint_name, child_column, parent_table, parent_column)
  loop
    table_oid := to_regclass(format('%I.%I', 'public', spec.child_table));
    parent_table_oid := to_regclass(format('%I.%I', 'public', spec.parent_table));

    if table_oid is null or parent_table_oid is null then
      raise exception
        'Expected relationship tables public.% and public.% to exist.',
        spec.child_table,
        spec.parent_table;
    end if;

    select array_agg(attribute.attnum::smallint order by expected.ordinality)
      into key_columns
      from unnest(array['organization_id', spec.child_column]::text[])
        with ordinality as expected(column_name, ordinality)
      join pg_attribute as attribute
        on attribute.attrelid = table_oid
       and attribute.attname = expected.column_name
       and attribute.attnum > 0
       and not attribute.attisdropped;

    select array_agg(attribute.attnum::smallint order by expected.ordinality)
      into parent_key_columns
      from unnest(array['organization_id', spec.parent_column]::text[])
        with ordinality as expected(column_name, ordinality)
      join pg_attribute as attribute
        on attribute.attrelid = parent_table_oid
       and attribute.attname = expected.column_name
       and attribute.attnum > 0
       and not attribute.attisdropped;

    if array_length(key_columns, 1) is distinct from 2
       or array_length(parent_key_columns, 1) is distinct from 2 then
      raise exception
        'Required organization-scoped relationship columns are missing for public.%.',
        spec.child_table;
    end if;

    relationship_attnum := key_columns[2];
    parent_id_attnum := parent_key_columns[2];

    select count(*)
      into legacy_fk_count
      from pg_constraint as constraint_row
     where constraint_row.contype = 'f'
       and constraint_row.conrelid = table_oid
       and constraint_row.confrelid = parent_table_oid
       and constraint_row.conkey = array[relationship_attnum]::smallint[]
       and constraint_row.confkey = array[parent_id_attnum]::smallint[];

    if legacy_fk_count <> 1 then
      raise exception
        'Expected exactly one existing single-column foreign key from public.%.% to public.%.%; found %.',
        spec.child_table,
        spec.child_column,
        spec.parent_table,
        spec.parent_column,
        legacy_fk_count;
    end if;

    select
      count(*),
      (array_agg(constraint_row.conname))[1],
      (array_agg(constraint_row.convalidated))[1]
      into existing_fk_count, existing_fk_name, existing_fk_validated
      from pg_constraint as constraint_row
     where constraint_row.contype = 'f'
       and constraint_row.conrelid = table_oid
       and constraint_row.confrelid = parent_table_oid
       and constraint_row.conkey = key_columns
       and constraint_row.confkey = parent_key_columns;

    if existing_fk_count > 1 then
      raise exception
        'Found multiple equivalent composite foreign keys on public.%.',
        spec.child_table;
    elsif existing_fk_count = 1 then
      if not existing_fk_validated then
        execute format(
          'alter table public.%I validate constraint %I',
          spec.child_table,
          existing_fk_name
        );
      end if;
      continue;
    end if;

    if exists (
      select 1
        from pg_constraint as constraint_row
       where constraint_row.conrelid = table_oid
         and constraint_row.conname = spec.constraint_name
    ) then
      raise exception
        'Constraint name % already exists on public.% with a different definition.',
        spec.constraint_name,
        spec.child_table;
    end if;

    execute format(
      'alter table public.%I add constraint %I foreign key (organization_id, %I) references public.%I (organization_id, %I)',
      spec.child_table,
      spec.constraint_name,
      spec.child_column,
      spec.parent_table,
      spec.parent_column
    );
  end loop;

  for policy_spec in
    select *
    from (values
      ('campaigns'),
      ('campaign_assets')
    ) as required(table_name)
  loop
    select count(*)
      into policy_count
      from pg_policies
     where schemaname = 'public'
       and tablename = policy_spec.table_name;

    if policy_count <> 1 then
      raise exception
        'Expected exactly one existing RLS policy on public.%; found %.',
        policy_spec.table_name,
        policy_count;
    end if;

    select policyname, permissive, roles, cmd, qual, with_check
      into existing_policy
      from pg_policies
     where schemaname = 'public'
       and tablename = policy_spec.table_name;

    if policy_spec.table_name = 'campaigns' then
      policy_predicate :=
        'public.is_org_member(campaigns.organization_id)
         and exists (
           select 1
             from public.clients client_row
            where client_row.id = campaigns.client_id
              and client_row.organization_id = campaigns.organization_id
         )';
    else
      policy_predicate :=
        'public.is_org_member(campaign_assets.organization_id)
         and exists (
           select 1
             from public.campaigns campaign_row
            where campaign_row.id = campaign_assets.campaign_id
              and campaign_row.organization_id = campaign_assets.organization_id
         )
         and exists (
           select 1
             from public.content_assets asset_row
            where asset_row.id = campaign_assets.content_asset_id
              and asset_row.organization_id = campaign_assets.organization_id
         )';
    end if;

    normalized_qual := lower(regexp_replace(
      replace(
        replace(
          replace(coalesce(existing_policy.qual, ''), 'public.', ''),
          'campaigns.',
          ''
        ),
        'campaign_assets.',
        ''
      ),
      '[[:space:]()]',
      '',
      'g'
    ));
    normalized_check := lower(regexp_replace(
      replace(
        replace(
          replace(coalesce(existing_policy.with_check, ''), 'public.', ''),
          'campaigns.',
          ''
        ),
        'campaign_assets.',
        ''
      ),
      '[[:space:]()]',
      '',
      'g'
    ));
    normalized_policy_predicate := lower(regexp_replace(
      replace(
        replace(
          replace(policy_predicate, 'public.', ''),
          'campaigns.',
          ''
        ),
        'campaign_assets.',
        ''
      ),
      '[[:space:]()]',
      '',
      'g'
    ));

    if existing_policy.cmd <> 'ALL'
       or existing_policy.permissive <> 'PERMISSIVE'
       or array_length(existing_policy.roles, 1) <> 1
       or existing_policy.roles[1] <> 'authenticated'::name then
      raise exception
        'The existing policy on public.% does not match the confirmed permissive ALL policy with authenticated as its only role; review it before applying this migration.',
        policy_spec.table_name;
    end if;

    policy_is_original :=
      normalized_qual = 'is_org_memberorganization_id'
      and (
        existing_policy.with_check is null
        or normalized_check = 'is_org_memberorganization_id'
      );
    policy_is_strengthened :=
      normalized_qual = normalized_policy_predicate
      and normalized_check = normalized_policy_predicate;

    if policy_is_strengthened then
      continue;
    elsif not policy_is_original then
      raise exception
        'The existing policy on public.% has an unexpected definition; expected the confirmed membership-only or migration-strengthened policy.',
        policy_spec.table_name;
    end if;

    execute format(
      'alter policy %I on public.%I using (%s) with check (%s)',
      existing_policy.policyname,
      policy_spec.table_name,
      policy_predicate,
      policy_predicate
    );
  end loop;

  select c.relrowsecurity
    into rls_enabled
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = 'campaigns';
  if not coalesce(rls_enabled, false) then
    raise exception 'Row-level security must remain enabled on public.campaigns.';
  end if;

  select c.relrowsecurity
    into rls_enabled
    from pg_class as c
    join pg_namespace as n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname = 'campaign_assets';
  if not coalesce(rls_enabled, false) then
    raise exception 'Row-level security must remain enabled on public.campaign_assets.';
  end if;

  for spec in
    select table_name
    from (values
      ('campaigns'),
      ('campaign_assets')
    ) as protected_tables(table_name)
  loop
    for privilege_spec in
      select privilege_name
      from (values
        ('SELECT'),
        ('INSERT'),
        ('UPDATE'),
        ('DELETE'),
        ('TRUNCATE'),
        ('REFERENCES'),
        ('TRIGGER')
      ) as table_privileges(privilege_name)
    loop
      if has_table_privilege(
        'service_role',
        format('public.%I', spec.table_name),
        privilege_spec.privilege_name
      ) then
        execute format(
          'grant %s on table public.%I to service_role',
          privilege_spec.privilege_name,
          spec.table_name
        );
      end if;
    end loop;
  end loop;

  execute 'revoke all privileges on table public.campaigns, public.campaign_assets from anon';
  execute 'revoke all privileges on table public.campaigns, public.campaign_assets from public';
  execute 'revoke all privileges on table public.campaigns, public.campaign_assets from authenticated';
  execute 'grant select, insert, update, delete on table public.campaigns, public.campaign_assets to authenticated';
end;
$migration$;

notify pgrst, 'reload schema';
