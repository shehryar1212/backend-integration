-- Read-only preflight for 20261128_secure_persistent_audit_logging.sql.
-- Run in Supabase SQL Editor before applying the migration. Every statement
-- below is a SELECT against catalogs or privilege-inspection functions.

-- 1. Confirm all expected tables exist and inspect their relation kinds/owners.
WITH expected_tables(table_name) AS (
  VALUES
    ('clients'),
    ('creators'),
    ('creator_clients'),
    ('content_assets'),
    ('usage_rights'),
    ('campaigns'),
    ('campaign_assets'),
    ('audit_logs')
)
SELECT
  expected.table_name,
  relation.oid IS NOT NULL AS exists_in_public,
  relation.relkind,
  CASE relation.relkind
    WHEN 'r' THEN 'ordinary table'
    WHEN 'p' THEN 'partitioned table'
    ELSE 'missing or unexpected relation kind'
  END AS relation_kind,
  pg_catalog.pg_get_userbyid(relation.relowner) AS table_owner
FROM expected_tables AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
ORDER BY expected.table_name;

-- 1b. Confirm the standard Supabase roles expected by the migration exist.
WITH expected_roles(role_name) AS (
  VALUES ('anon'), ('authenticated'), ('service_role')
)
SELECT
  expected.role_name,
  role.oid IS NOT NULL AS role_exists,
  role.rolinherit,
  role.rolcanlogin
FROM expected_roles AS expected
LEFT JOIN pg_catalog.pg_roles AS role
  ON role.rolname = expected.role_name
ORDER BY expected.role_name;

-- 2. Inspect audit_logs RLS flags and every policy, including policy roles,
-- command, USING, and WITH CHECK. The LEFT JOIN emits a row if no policy exists.
SELECT
  relation.oid IS NOT NULL AS audit_logs_exists,
  relation.relrowsecurity AS rls_enabled,
  relation.relforcerowsecurity AS force_rls,
  policy.policyname,
  policy.permissive,
  policy.roles,
  policy.cmd,
  policy.qual AS using_expression,
  policy.with_check
FROM (SELECT pg_catalog.to_regclass('public.audit_logs') AS table_oid) AS target
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.oid = target.table_oid
LEFT JOIN pg_catalog.pg_policies AS policy
  ON policy.schemaname = 'public'
 AND policy.tablename = 'audit_logs'
ORDER BY policy.policyname NULLS FIRST;

-- 3. Check expected signatures, owners, SECURITY DEFINER status, and function
-- configuration for all eight audit functions. Missing functions remain visible.
WITH expected_functions(function_name, signature) AS (
  VALUES
    ('crm_audit_write_v1', 'public.crm_audit_write_v1(uuid,text,text,uuid,text,jsonb,jsonb)'),
    ('crm_audit_clients_v1', 'public.crm_audit_clients_v1()'),
    ('crm_audit_creators_v1', 'public.crm_audit_creators_v1()'),
    ('crm_audit_creator_clients_v1', 'public.crm_audit_creator_clients_v1()'),
    ('crm_audit_content_assets_v1', 'public.crm_audit_content_assets_v1()'),
    ('crm_audit_usage_rights_v1', 'public.crm_audit_usage_rights_v1()'),
    ('crm_audit_campaigns_v1', 'public.crm_audit_campaigns_v1()'),
    ('crm_audit_campaign_assets_v1', 'public.crm_audit_campaign_assets_v1()')
)
SELECT
  expected.function_name,
  expected.signature,
  function_row.oid IS NOT NULL AS function_exists,
  pg_catalog.pg_get_userbyid(function_row.proowner) AS function_owner,
  pg_catalog.pg_get_userbyid(table_row.relowner) AS audit_logs_owner,
  function_row.prosecdef AS is_security_definer,
  function_row.proconfig AS function_settings,
  pg_catalog.pg_get_function_identity_arguments(function_row.oid) AS identity_arguments
FROM expected_functions AS expected
LEFT JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = pg_catalog.to_regprocedure(expected.signature)
LEFT JOIN pg_catalog.pg_class AS table_row
  ON table_row.oid = pg_catalog.to_regclass('public.audit_logs')
ORDER BY expected.function_name;

-- 4. Show every direct table-level grant on the eight relevant tables.
-- PUBLIC appears as grantee_name = 'PUBLIC'. ACL defaults are expanded too,
-- so owner privileges remain visible even when relacl is NULL.
WITH expected_tables(table_name) AS (
  VALUES
    ('clients'),
    ('creators'),
    ('creator_clients'),
    ('content_assets'),
    ('usage_rights'),
    ('campaigns'),
    ('campaign_assets'),
    ('audit_logs')
)
SELECT
  expected.table_name,
  relation.oid IS NOT NULL AS table_exists,
  CASE
    WHEN acl.grantee = 0 THEN 'PUBLIC'
    ELSE pg_catalog.pg_get_userbyid(acl.grantee)
  END AS grantee_name,
  pg_catalog.pg_get_userbyid(acl.grantor) AS grantor_name,
  acl.privilege_type,
  acl.is_grantable
FROM expected_tables AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
LEFT JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(relation.relacl, pg_catalog.acldefault('r', relation.relowner))
) AS acl
  ON relation.oid IS NOT NULL
ORDER BY expected.table_name, grantee_name NULLS FIRST, acl.privilege_type;

-- 4b. Inspect direct column-level grants on audit_logs. These are separate
-- from relation-level grants and are also changed by the proposed migration.
SELECT
  attribute.attname AS column_name,
  CASE
    WHEN acl.grantee = 0 THEN 'PUBLIC'
    ELSE pg_catalog.pg_get_userbyid(acl.grantee)
  END AS grantee_name,
  pg_catalog.pg_get_userbyid(acl.grantor) AS grantor_name,
  acl.privilege_type,
  acl.is_grantable
FROM pg_catalog.pg_attribute AS attribute
LEFT JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) AS acl
  ON true
WHERE attribute.attrelid = pg_catalog.to_regclass('public.audit_logs')
  AND attribute.attnum > 0
  AND NOT attribute.attisdropped
ORDER BY attribute.attnum, grantee_name NULLS FIRST, acl.privilege_type;

-- 5. Show effective table privileges for every non-owner role on the eight
-- tables. Results include inherited membership and PUBLIC grants. PUBLIC itself
-- is not a role; its direct grants are reported by query 4.
WITH expected_tables(table_name) AS (
  VALUES
    ('clients'),
    ('creators'),
    ('creator_clients'),
    ('content_assets'),
    ('usage_rights'),
    ('campaigns'),
    ('campaign_assets'),
    ('audit_logs')
),
privileges(privilege_name) AS (
  VALUES
    ('SELECT'),
    ('INSERT'),
    ('UPDATE'),
    ('DELETE'),
    ('TRUNCATE'),
    ('MAINTAIN'),
    ('REFERENCES'),
    ('TRIGGER')
)
SELECT
  expected.table_name,
  relation.oid IS NOT NULL AS table_exists,
  role.rolname,
  role.oid = relation.relowner AS role_is_table_owner,
  CASE
    WHEN role.rolname IN ('anon', 'authenticated', 'service_role') THEN role.rolname
    ELSE 'other non-owner role'
  END AS role_group,
  privilege.privilege_name,
  CASE
    WHEN relation.oid IS NULL THEN NULL
    ELSE pg_catalog.has_table_privilege(role.oid, relation.oid, privilege.privilege_name)
  END AS has_effective_privilege
FROM expected_tables AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
JOIN pg_catalog.pg_roles AS role
  ON relation.oid IS NULL
  OR role.oid <> relation.relowner
  OR role.rolname IN ('anon', 'authenticated', 'service_role')
CROSS JOIN privileges AS privilege
ORDER BY expected.table_name, role.rolname, privilege.privilege_name;

-- 5b. Check effective column-level privileges on audit_logs, including
-- membership-derived and relation-level access. PUBLIC grants are visible in
-- query 4b; these results cover actual database roles.
SELECT
  attribute.attname AS column_name,
  role.rolname,
  role.oid = relation.relowner AS role_is_table_owner,
  privilege.privilege_name,
  pg_catalog.has_column_privilege(
    role.oid,
    relation.oid,
    attribute.attname,
    privilege.privilege_name
  ) AS has_effective_column_privilege
FROM pg_catalog.pg_class AS relation
JOIN pg_catalog.pg_attribute AS attribute
  ON attribute.attrelid = relation.oid
CROSS JOIN pg_catalog.pg_roles AS role
CROSS JOIN (
  VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES')
) AS privilege(privilege_name)
WHERE relation.oid = pg_catalog.to_regclass('public.audit_logs')
  AND attribute.attnum > 0
  AND NOT attribute.attisdropped
  AND (
    role.oid <> relation.relowner
    OR role.rolname IN ('anon', 'authenticated', 'service_role')
  )
ORDER BY attribute.attnum, role.rolname, privilege.privilege_name;

-- 6. Specifically list roles with effective TRUNCATE on the seven business
-- tables. A true result is important because TRUNCATE does not fire row triggers.
WITH business_tables(table_name) AS (
  VALUES
    ('clients'),
    ('creators'),
    ('creator_clients'),
    ('content_assets'),
    ('usage_rights'),
    ('campaigns'),
    ('campaign_assets')
)
SELECT
  expected.table_name,
  relation.oid IS NOT NULL AS table_exists,
  role.rolname,
  role.oid = relation.relowner AS role_is_table_owner,
  CASE
    WHEN relation.oid IS NULL THEN NULL
    ELSE pg_catalog.has_table_privilege(role.oid, relation.oid, 'TRUNCATE')
  END AS has_effective_truncate
FROM business_tables AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
CROSS JOIN pg_catalog.pg_roles AS role
ORDER BY expected.table_name, role.rolname;

-- 6b. Specifically list roles with effective MAINTAIN on the seven business
-- tables. This is separate from row-level mutation privileges.
WITH business_tables(table_name) AS (
  VALUES
    ('clients'),
    ('creators'),
    ('creator_clients'),
    ('content_assets'),
    ('usage_rights'),
    ('campaigns'),
    ('campaign_assets')
)
SELECT
  expected.table_name,
  relation.oid IS NOT NULL AS table_exists,
  role.rolname,
  role.oid = relation.relowner AS role_is_table_owner,
  CASE
    WHEN relation.oid IS NULL THEN NULL
    ELSE pg_catalog.has_table_privilege(role.oid, relation.oid, 'MAINTAIN')
  END AS has_effective_maintain
FROM business_tables AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
CROSS JOIN pg_catalog.pg_roles AS role
ORDER BY expected.table_name, role.rolname;

-- 7. List direct EXECUTE grants for the exact eight expected functions.
-- PUBLIC grants are shown explicitly; missing functions still produce a row.
WITH expected_functions(function_name, signature) AS (
  VALUES
    ('crm_audit_write_v1', 'public.crm_audit_write_v1(uuid,text,text,uuid,text,jsonb,jsonb)'),
    ('crm_audit_clients_v1', 'public.crm_audit_clients_v1()'),
    ('crm_audit_creators_v1', 'public.crm_audit_creators_v1()'),
    ('crm_audit_creator_clients_v1', 'public.crm_audit_creator_clients_v1()'),
    ('crm_audit_content_assets_v1', 'public.crm_audit_content_assets_v1()'),
    ('crm_audit_usage_rights_v1', 'public.crm_audit_usage_rights_v1()'),
    ('crm_audit_campaigns_v1', 'public.crm_audit_campaigns_v1()'),
    ('crm_audit_campaign_assets_v1', 'public.crm_audit_campaign_assets_v1()')
)
SELECT
  expected.function_name,
  expected.signature,
  function_row.oid IS NOT NULL AS function_exists,
  CASE
    WHEN acl.grantee = 0 THEN 'PUBLIC'
    ELSE pg_catalog.pg_get_userbyid(acl.grantee)
  END AS grantee_name,
  pg_catalog.pg_get_userbyid(acl.grantor) AS grantor_name,
  acl.privilege_type,
  acl.is_grantable
FROM expected_functions AS expected
LEFT JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = pg_catalog.to_regprocedure(expected.signature)
LEFT JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(function_row.proacl, pg_catalog.acldefault('f', function_row.proowner))
) AS acl
  ON function_row.oid IS NOT NULL
ORDER BY expected.function_name, grantee_name NULLS FIRST;

-- 8. Show effective EXECUTE access for every non-owner role on each existing
-- expected function. This includes custom roles and inherited memberships.
WITH expected_functions(function_name, signature) AS (
  VALUES
    ('crm_audit_write_v1', 'public.crm_audit_write_v1(uuid,text,text,uuid,text,jsonb,jsonb)'),
    ('crm_audit_clients_v1', 'public.crm_audit_clients_v1()'),
    ('crm_audit_creators_v1', 'public.crm_audit_creators_v1()'),
    ('crm_audit_creator_clients_v1', 'public.crm_audit_creator_clients_v1()'),
    ('crm_audit_content_assets_v1', 'public.crm_audit_content_assets_v1()'),
    ('crm_audit_usage_rights_v1', 'public.crm_audit_usage_rights_v1()'),
    ('crm_audit_campaigns_v1', 'public.crm_audit_campaigns_v1()'),
    ('crm_audit_campaign_assets_v1', 'public.crm_audit_campaign_assets_v1()')
)
SELECT
  expected.function_name,
  expected.signature,
  function_row.oid IS NOT NULL AS function_exists,
  role.rolname,
  role.oid = function_row.proowner AS role_is_function_owner,
  CASE
    WHEN role.rolname IN ('anon', 'authenticated', 'service_role') THEN role.rolname
    ELSE 'other non-owner role'
  END AS role_group,
  CASE
    WHEN function_row.oid IS NULL THEN NULL
    ELSE pg_catalog.has_function_privilege(role.oid, function_row.oid, 'EXECUTE')
  END AS has_effective_execute
FROM expected_functions AS expected
LEFT JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = pg_catalog.to_regprocedure(expected.signature)
JOIN pg_catalog.pg_roles AS role
  ON function_row.oid IS NULL
  OR role.oid <> function_row.proowner
  OR role.rolname IN ('anon', 'authenticated', 'service_role')
ORDER BY expected.function_name, role.rolname;

-- 9. Verify the actor_id -> auth.users(id) foreign key and report its actions.
-- This returns a row even if a required table or column/FK is missing.
WITH audit_table AS (
  SELECT pg_catalog.to_regclass('public.audit_logs') AS relation_oid
),
actor_column AS (
  SELECT attribute.attnum::smallint AS attnum, attribute.attnotnull
  FROM pg_catalog.pg_attribute AS attribute
  JOIN audit_table AS audit
    ON attribute.attrelid = audit.relation_oid
  WHERE attribute.attname = 'actor_id'
    AND attribute.attnum > 0
    AND NOT attribute.attisdropped
),
auth_user_id AS (
  SELECT attribute.attnum::smallint AS attnum
  FROM pg_catalog.pg_attribute AS attribute
  WHERE attribute.attrelid = pg_catalog.to_regclass('auth.users')
    AND attribute.attname = 'id'
    AND attribute.attnum > 0
    AND NOT attribute.attisdropped
)
SELECT
  audit.relation_oid IS NOT NULL AS audit_logs_exists,
  actor.attnum IS NOT NULL AS actor_id_column_exists,
  actor.attnum IS NOT NULL AND NOT actor.attnotnull AS actor_id_is_nullable,
  auth_id.attnum IS NOT NULL AS auth_users_id_exists,
  constraint_row.conname AS constraint_name,
  constraint_row.oid IS NOT NULL AS actor_id_foreign_key_exists,
  COALESCE(
    constraint_row.confrelid = pg_catalog.to_regclass('auth.users')
      AND constraint_row.conkey = ARRAY[actor.attnum]::smallint[]
      AND constraint_row.confkey = ARRAY[auth_id.attnum]::smallint[],
    false
  )
    AS references_auth_users_id,
  constraint_row.confrelid::pg_catalog.regclass AS referenced_relation,
  CASE constraint_row.confdeltype
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
    ELSE NULL
  END AS on_delete,
  CASE constraint_row.confupdtype
    WHEN 'a' THEN 'NO ACTION'
    WHEN 'r' THEN 'RESTRICT'
    WHEN 'c' THEN 'CASCADE'
    WHEN 'n' THEN 'SET NULL'
    WHEN 'd' THEN 'SET DEFAULT'
    ELSE NULL
  END AS on_update,
  constraint_row.convalidated,
  constraint_row.condeferrable,
  CASE
    WHEN constraint_row.oid IS NULL THEN NULL
    ELSE pg_catalog.pg_get_constraintdef(constraint_row.oid, true)
  END AS constraint_definition
FROM audit_table AS audit
LEFT JOIN actor_column AS actor ON true
LEFT JOIN auth_user_id AS auth_id ON true
LEFT JOIN pg_catalog.pg_constraint AS constraint_row
  ON constraint_row.conrelid = audit.relation_oid
 AND constraint_row.contype = 'f'
 AND actor.attnum = ANY(constraint_row.conkey);

-- 10. Verify the three usage-rights fields passed to btrim by the proposed
-- trigger function. typcategory = 'S' is the same string-category check used
-- by the migration preflight.
WITH expected_columns(table_name, column_name) AS (
  VALUES
    ('usage_rights', 'exclusivity_terms'),
    ('usage_rights', 'usage_restrictions'),
    ('usage_rights', 'permission_evidence')
)
SELECT
  expected.table_name,
  expected.column_name,
  attribute.attnum IS NOT NULL AS column_exists,
  pg_catalog.format_type(attribute.atttypid, attribute.atttypmod) AS actual_type,
  type_row.typcategory,
  type_row.typcategory = 'S' AS string_compatible_for_btrim
FROM expected_columns AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
LEFT JOIN pg_catalog.pg_attribute AS attribute
  ON attribute.attrelid = relation.oid
 AND attribute.attname = expected.column_name
 AND attribute.attnum > 0
 AND NOT attribute.attisdropped
LEFT JOIN pg_catalog.pg_type AS type_row
  ON type_row.oid = attribute.atttypid
ORDER BY expected.column_name;

-- 11. Check all columns used by the audit triggers and the writer. expected_type
-- is populated where the migration requires an exact type; NULL means presence
-- is required but the migration does not impose a specific type.
WITH expected_columns(table_name, column_name, expected_type, required_column) AS (
  VALUES
    ('audit_logs', 'id', 'uuid', true),
    ('audit_logs', 'organization_id', 'uuid', true),
    ('audit_logs', 'action', 'text', true),
    ('audit_logs', 'entity_type', 'text', true),
    ('audit_logs', 'entity_id', 'uuid', true),
    ('audit_logs', 'entity_label', 'text', true),
    ('audit_logs', 'actor_id', 'uuid', true),
    ('audit_logs', 'created_at', 'timestamp with time zone', true),
    ('audit_logs', 'details', 'jsonb', false),
    ('clients', 'id', 'uuid', true),
    ('clients', 'organization_id', 'uuid', true),
    ('clients', 'brand_name', NULL, true),
    ('clients', 'industry', NULL, true),
    ('clients', 'primary_market', NULL, true),
    ('creators', 'id', 'uuid', true),
    ('creators', 'organization_id', 'uuid', true),
    ('creators', 'full_name', NULL, true),
    ('creators', 'primary_platform', NULL, true),
    ('creators', 'country', NULL, true),
    ('creator_clients', 'organization_id', 'uuid', true),
    ('creator_clients', 'creator_id', 'uuid', true),
    ('creator_clients', 'client_id', 'uuid', true),
    ('content_assets', 'id', 'uuid', true),
    ('content_assets', 'organization_id', 'uuid', true),
    ('content_assets', 'title', NULL, true),
    ('content_assets', 'creator_id', 'uuid', true),
    ('content_assets', 'client_id', 'uuid', true),
    ('content_assets', 'platform', NULL, true),
    ('content_assets', 'content_type', NULL, true),
    ('content_assets', 'date_added', NULL, true),
    ('content_assets', 'duration_or_format', NULL, true),
    ('usage_rights', 'id', 'uuid', true),
    ('usage_rights', 'organization_id', 'uuid', true),
    ('usage_rights', 'creator_id', 'uuid', true),
    ('usage_rights', 'content_asset_id', 'uuid', true),
    ('usage_rights', 'client_id', 'uuid', true),
    ('usage_rights', 'permission_type', NULL, true),
    ('usage_rights', 'allowed_platforms', NULL, true),
    ('usage_rights', 'usage_types', NULL, true),
    ('usage_rights', 'territory', NULL, true),
    ('usage_rights', 'start_date', NULL, true),
    ('usage_rights', 'expiration_date', NULL, true),
    ('usage_rights', 'exclusivity_terms', NULL, true),
    ('usage_rights', 'usage_restrictions', NULL, true),
    ('usage_rights', 'document_id', 'uuid', true),
    ('usage_rights', 'document_name', NULL, true),
    ('usage_rights', 'permission_evidence', NULL, true),
    ('usage_rights', 'manual_status', NULL, true),
    ('campaigns', 'id', 'uuid', true),
    ('campaigns', 'organization_id', 'uuid', true),
    ('campaigns', 'name', NULL, true),
    ('campaigns', 'client_id', 'uuid', true),
    ('campaigns', 'start_date', NULL, true),
    ('campaigns', 'end_date', NULL, true),
    ('campaigns', 'intended_platforms', NULL, true),
    ('campaigns', 'intended_usage_types', NULL, true),
    ('campaigns', 'target_territory', NULL, true),
    ('campaigns', 'status', NULL, true),
    ('campaign_assets', 'organization_id', 'uuid', true),
    ('campaign_assets', 'campaign_id', 'uuid', true),
    ('campaign_assets', 'content_asset_id', 'uuid', true)
)
SELECT
  expected.table_name,
  expected.column_name,
  expected.required_column,
  expected.expected_type,
  attribute.attnum IS NOT NULL AS column_exists,
  pg_catalog.format_type(attribute.atttypid, attribute.atttypmod) AS actual_type,
  CASE
    WHEN attribute.attnum IS NULL AND NOT expected.required_column
      THEN 'OPTIONAL COLUMN ABSENT; migration may add it'
    WHEN attribute.attnum IS NULL THEN 'MISSING'
    WHEN expected.expected_type IS NULL THEN 'PRESENT; inspect actual_type'
    WHEN expected.expected_type = 'uuid'
      AND attribute.atttypid = 'uuid'::pg_catalog.regtype THEN 'MATCH'
    WHEN expected.expected_type = 'jsonb'
      AND attribute.atttypid = 'jsonb'::pg_catalog.regtype THEN 'MATCH'
    WHEN expected.expected_type = 'text'
      AND attribute.atttypid = 'text'::pg_catalog.regtype THEN 'MATCH'
    WHEN expected.expected_type = 'timestamp with time zone'
      AND attribute.atttypid = 'timestamp with time zone'::pg_catalog.regtype THEN 'MATCH'
    ELSE 'TYPE MISMATCH'
  END AS check_result
FROM expected_columns AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
LEFT JOIN pg_catalog.pg_attribute AS attribute
  ON attribute.attrelid = relation.oid
 AND attribute.attname = expected.column_name
 AND attribute.attnum > 0
 AND NOT attribute.attisdropped
ORDER BY expected.table_name, expected.column_name;

-- 12. Check each expected audit trigger, including missing triggers and
-- unexpected functions/events on an expected trigger name.
WITH expected_triggers(table_name, trigger_name, function_name) AS (
  VALUES
    ('clients', 'crm_audit_clients_v1', 'crm_audit_clients_v1'),
    ('creators', 'crm_audit_creators_v1', 'crm_audit_creators_v1'),
    ('creator_clients', 'crm_audit_creator_clients_v1', 'crm_audit_creator_clients_v1'),
    ('content_assets', 'crm_audit_content_assets_v1', 'crm_audit_content_assets_v1'),
    ('usage_rights', 'crm_audit_usage_rights_v1', 'crm_audit_usage_rights_v1'),
    ('campaigns', 'crm_audit_campaigns_v1', 'crm_audit_campaigns_v1'),
    ('campaign_assets', 'crm_audit_campaign_assets_v1', 'crm_audit_campaign_assets_v1')
)
SELECT
  expected.table_name,
  expected.trigger_name AS expected_trigger_name,
  expected.function_name AS expected_function_name,
  relation.oid IS NOT NULL AS table_exists,
  trigger_row.oid IS NOT NULL AS expected_trigger_exists,
  trigger_row.tgtype,
  (trigger_row.tgtype & 1) <> 0 AS is_row_trigger,
  (trigger_row.tgtype & 4) <> 0 AS fires_on_insert,
  (trigger_row.tgtype & 8) <> 0 AS fires_on_delete,
  (trigger_row.tgtype & 16) <> 0 AS fires_on_update,
  (trigger_row.tgtype & 2) <> 0 AS is_before_trigger,
  trigger_row.tgenabled,
  namespace.nspname AS actual_function_schema,
  function_row.proname AS actual_function_name,
  CASE
    WHEN trigger_row.oid IS NULL THEN 'MISSING'
    WHEN namespace.nspname = 'public'
      AND function_row.proname = expected.function_name
      AND trigger_row.tgtype = 29
      AND trigger_row.tgenabled = 'O' THEN 'EXPECTED CONFIGURATION'
    ELSE 'CONFLICT: inspect trigger definition'
  END AS check_result,
  pg_catalog.pg_get_triggerdef(trigger_row.oid, true) AS trigger_definition
FROM expected_triggers AS expected
LEFT JOIN pg_catalog.pg_class AS relation
  ON relation.relnamespace = 'public'::pg_catalog.regnamespace
 AND relation.relname = expected.table_name
LEFT JOIN pg_catalog.pg_trigger AS trigger_row
  ON trigger_row.tgrelid = relation.oid
 AND trigger_row.tgname = expected.trigger_name
 AND NOT trigger_row.tgisinternal
LEFT JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = trigger_row.tgfoid
LEFT JOIN pg_catalog.pg_namespace AS namespace
  ON namespace.oid = function_row.pronamespace
ORDER BY expected.table_name;

-- 12b. List all non-internal triggers on the seven business tables and
-- audit_logs, including additional triggers that could affect event behavior.
SELECT
  relation.relname AS table_name,
  trigger_row.tgname AS trigger_name,
  namespace.nspname AS function_schema,
  function_row.proname AS function_name,
  trigger_row.tgtype,
  (trigger_row.tgtype & 1) <> 0 AS is_row_trigger,
  (trigger_row.tgtype & 4) <> 0 AS fires_on_insert,
  (trigger_row.tgtype & 8) <> 0 AS fires_on_delete,
  (trigger_row.tgtype & 16) <> 0 AS fires_on_update,
  (trigger_row.tgtype & 2) <> 0 AS is_before_trigger,
  trigger_row.tgenabled,
  pg_catalog.pg_get_triggerdef(trigger_row.oid, true) AS trigger_definition
FROM pg_catalog.pg_trigger AS trigger_row
JOIN pg_catalog.pg_class AS relation
  ON relation.oid = trigger_row.tgrelid
JOIN pg_catalog.pg_namespace AS table_namespace
  ON table_namespace.oid = relation.relnamespace
JOIN pg_catalog.pg_proc AS function_row
  ON function_row.oid = trigger_row.tgfoid
JOIN pg_catalog.pg_namespace AS namespace
  ON namespace.oid = function_row.pronamespace
WHERE table_namespace.nspname = 'public'
  AND relation.relname IN (
    'clients',
    'creators',
    'creator_clients',
    'content_assets',
    'usage_rights',
    'campaigns',
    'campaign_assets',
    'audit_logs'
  )
  AND NOT trigger_row.tgisinternal
ORDER BY relation.relname, trigger_row.tgname;

-- 13. Inspect all existing overloads/definitions with the expected audit
-- function names. Unexpected signatures or bodies require review before applying.
WITH expected_functions(function_name, signature) AS (
  VALUES
    ('crm_audit_write_v1', 'public.crm_audit_write_v1(uuid,text,text,uuid,text,jsonb,jsonb)'),
    ('crm_audit_clients_v1', 'public.crm_audit_clients_v1()'),
    ('crm_audit_creators_v1', 'public.crm_audit_creators_v1()'),
    ('crm_audit_creator_clients_v1', 'public.crm_audit_creator_clients_v1()'),
    ('crm_audit_content_assets_v1', 'public.crm_audit_content_assets_v1()'),
    ('crm_audit_usage_rights_v1', 'public.crm_audit_usage_rights_v1()'),
    ('crm_audit_campaigns_v1', 'public.crm_audit_campaigns_v1()'),
    ('crm_audit_campaign_assets_v1', 'public.crm_audit_campaign_assets_v1()')
)
SELECT
  function_row.oid::pg_catalog.regprocedure AS actual_signature,
  function_row.proname,
  pg_catalog.pg_get_userbyid(function_row.proowner) AS function_owner,
  function_row.prosecdef AS is_security_definer,
  function_row.proconfig AS function_settings,
  EXISTS (
    SELECT 1
    FROM expected_functions AS expected
    WHERE expected.function_name = function_row.proname
      AND pg_catalog.to_regprocedure(expected.signature) = function_row.oid
  ) AS is_expected_signature,
  pg_catalog.pg_get_functiondef(function_row.oid) AS function_definition
FROM pg_catalog.pg_proc AS function_row
JOIN pg_catalog.pg_namespace AS namespace
  ON namespace.oid = function_row.pronamespace
WHERE namespace.nspname = 'public'
  AND function_row.proname IN (
    'crm_audit_write_v1',
    'crm_audit_clients_v1',
    'crm_audit_creators_v1',
    'crm_audit_creator_clients_v1',
    'crm_audit_content_assets_v1',
    'crm_audit_usage_rights_v1',
    'crm_audit_campaigns_v1',
    'crm_audit_campaign_assets_v1'
  )
ORDER BY function_row.proname, actual_signature;

-- 14. Check the named organization/timestamp index and any structurally
-- equivalent valid btree index. A count of zero means no equivalent index found.
WITH audit_table AS (
  SELECT pg_catalog.to_regclass('public.audit_logs') AS relation_oid
)
SELECT
  audit_table.relation_oid IS NOT NULL AS audit_logs_exists,
  named_index.oid IS NOT NULL AS named_index_object_exists,
  named_index.relkind AS named_object_kind,
  CASE
    WHEN named_index_index.indexrelid IS NULL THEN NULL
    ELSE pg_catalog.pg_get_indexdef(named_index.oid)
  END AS named_index_definition,
  (
    SELECT count(*)
    FROM pg_catalog.pg_index AS index_row
    JOIN pg_catalog.pg_class AS index_relation
      ON index_relation.oid = index_row.indexrelid
    JOIN pg_catalog.pg_am AS access_method
      ON access_method.oid = index_relation.relam
    WHERE index_row.indrelid = audit_table.relation_oid
      AND index_row.indisvalid
      AND index_row.indisready
      AND NOT index_row.indisunique
      AND NOT index_row.indisprimary
      AND index_row.indpred IS NULL
      AND index_row.indexprs IS NULL
      AND index_row.indnkeyatts = 2
      AND index_row.indnatts = 2
      AND access_method.amname = 'btree'
      AND pg_catalog.pg_get_indexdef(index_row.indexrelid, 1, true) = 'organization_id'
      AND pg_catalog.pg_get_indexdef(index_row.indexrelid, 2, true) = 'created_at DESC'
  ) AS equivalent_valid_index_count,
  (
    SELECT pg_catalog.array_agg(index_relation.relname ORDER BY index_relation.relname)
    FROM pg_catalog.pg_index AS index_row
    JOIN pg_catalog.pg_class AS index_relation
      ON index_relation.oid = index_row.indexrelid
    JOIN pg_catalog.pg_am AS access_method
      ON access_method.oid = index_relation.relam
    WHERE index_row.indrelid = audit_table.relation_oid
      AND index_row.indisvalid
      AND index_row.indisready
      AND NOT index_row.indisunique
      AND NOT index_row.indisprimary
      AND index_row.indpred IS NULL
      AND index_row.indexprs IS NULL
      AND index_row.indnkeyatts = 2
      AND index_row.indnatts = 2
      AND access_method.amname = 'btree'
      AND pg_catalog.pg_get_indexdef(index_row.indexrelid, 1, true) = 'organization_id'
      AND pg_catalog.pg_get_indexdef(index_row.indexrelid, 2, true) = 'created_at DESC'
  ) AS equivalent_index_names
FROM audit_table
LEFT JOIN pg_catalog.pg_class AS named_index
  ON named_index.relnamespace = 'public'::pg_catalog.regnamespace
 AND named_index.relname = 'audit_logs_organization_created_at_idx'
LEFT JOIN pg_catalog.pg_index AS named_index_index
  ON named_index_index.indexrelid = named_index.oid;

-- 15. Show direct and transitive role-membership paths. Effective privilege
-- results in queries 5 and 8 are authoritative for actual table/function access.
WITH RECURSIVE role_paths(member_oid, granted_role_oid, role_path, depth) AS (
  SELECT
    membership.member,
    membership.roleid,
    ARRAY[membership.member, membership.roleid]::oid[],
    1
  FROM pg_catalog.pg_auth_members AS membership

  UNION ALL

  SELECT
    path.member_oid,
    membership.roleid,
    pg_catalog.array_append(path.role_path, membership.roleid),
    path.depth + 1
  FROM role_paths AS path
  JOIN pg_catalog.pg_auth_members AS membership
    ON membership.member = path.granted_role_oid
  WHERE NOT membership.roleid = ANY(path.role_path)
)
SELECT
  pg_catalog.pg_get_userbyid(path.member_oid) AS member_role,
  pg_catalog.pg_get_userbyid(path.granted_role_oid) AS inherited_or_assumable_role,
  path.depth,
  path.depth = 1 AS direct_membership,
  pg_catalog.array_to_string(
    ARRAY(
      SELECT pg_catalog.pg_get_userbyid(path_role.role_oid)
      FROM pg_catalog.unnest(path.role_path) AS path_role(role_oid)
    ),
    ' -> '
  ) AS membership_path,
  member_role.rolinherit AS member_role_inherits_by_default,
  granted_role.rolinherit AS granted_role_inherits_by_default
FROM role_paths AS path
JOIN pg_catalog.pg_roles AS member_role
  ON member_role.oid = path.member_oid
JOIN pg_catalog.pg_roles AS granted_role
  ON granted_role.oid = path.granted_role_oid
ORDER BY member_role.rolname, path.depth, granted_role.rolname;
