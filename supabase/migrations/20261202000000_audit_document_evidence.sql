begin;

do $preflight$
declare
  v_audit_owner name;
begin
  if to_regclass('public.documents') is null then
    raise exception 'Expected public.documents to exist. Apply the private document storage migration first.';
  end if;
  if to_regclass('public.audit_logs') is null then
    raise exception 'Expected public.audit_logs to exist. Apply the persistent audit logging migration first.';
  end if;
  if to_regprocedure('public.is_org_member(uuid)') is null then
    raise exception 'Expected public.is_org_member(uuid) to exist.';
  end if;
  if to_regprocedure('auth.uid()') is null then
    raise exception 'Expected auth.uid() to exist.';
  end if;
  if not exists (
    select 1 from pg_attribute
     where attrelid = 'public.audit_logs'::regclass
       and attname = 'details' and atttypid = 'jsonb'::regtype
       and attnum > 0 and not attisdropped
  ) then
    raise exception 'Expected public.audit_logs.details JSONB column.';
  end if;
  select pg_get_userbyid(c.relowner)
    into v_audit_owner
    from pg_class c
   where c.oid = 'public.audit_logs'::regclass;
  if v_audit_owner is null then
    raise exception 'Could not determine the audit_logs table owner.';
  end if;
end;
$preflight$;

create or replace function public.crm_audit_documents_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_organization_id uuid;
  v_document_id uuid;
  v_label text;
  v_action text;
  v_actor_id uuid;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_changed_fields text[] := array[]::text[];
  v_key text;
begin
  if tg_op = 'DELETE' then
    v_organization_id := old.organization_id;
    v_document_id := old.id;
    v_label := coalesce(old.title, old.file_name, 'Document');
    v_action := 'DELETE';
    v_before := jsonb_build_object(
      'title', old.title,
      'document_type', old.document_type,
      'client_id', old.client_id,
      'creator_id', old.creator_id,
      'file_name', old.file_name
    );
  elsif tg_op = 'INSERT' then
    v_organization_id := new.organization_id;
    v_document_id := new.id;
    v_label := coalesce(new.title, new.file_name, 'Document');
    v_action := 'CREATE';
    v_after := jsonb_build_object(
      'title', new.title,
      'document_type', new.document_type,
      'client_id', new.client_id,
      'creator_id', new.creator_id,
      'file_name', new.file_name
    );
  else
    if new.organization_id is distinct from old.organization_id then
      raise exception 'A document cannot be moved between organizations.';
    end if;
    v_organization_id := new.organization_id;
    v_document_id := new.id;
    v_label := coalesce(new.title, new.file_name, 'Document');
    v_action := 'UPDATE';
    v_before := jsonb_build_object(
      'title', old.title,
      'document_type', old.document_type,
      'client_id', old.client_id,
      'creator_id', old.creator_id,
      'file_name', old.file_name
    );
    v_after := jsonb_build_object(
      'title', new.title,
      'document_type', new.document_type,
      'client_id', new.client_id,
      'creator_id', new.creator_id,
      'file_name', new.file_name
    );
    if v_before = v_after then
      return new;
    end if;
    for v_key in
      select key from jsonb_object_keys(v_before) as before_keys(key)
      union
      select key from jsonb_object_keys(v_after) as after_keys(key)
    loop
      if (v_before -> v_key) is distinct from (v_after -> v_key) then
        v_changed_fields := array_append(v_changed_fields, v_key);
      end if;
    end loop;
  end if;

  v_actor_id := auth.uid();
  if v_actor_id is not null
     and not coalesce(public.is_org_member(v_organization_id), false) then
    raise exception 'The authenticated actor is not a member of the affected organization.';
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
    v_organization_id,
    v_action,
    'document',
    v_document_id,
    v_label,
    v_actor_id,
    case
      when v_action = 'CREATE' then jsonb_build_object('after', v_after)
      when v_action = 'DELETE' then jsonb_build_object('before', v_before)
      else jsonb_build_object(
        'before', v_before,
        'after', v_after,
        'changed_fields', to_jsonb(v_changed_fields)
      )
    end
  );

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

do $owner$
declare
  v_audit_owner name;
begin
  select pg_get_userbyid(c.relowner)
    into v_audit_owner
    from pg_class c
   where c.oid = 'public.audit_logs'::regclass;
  execute format(
    'alter function public.crm_audit_documents_v1() owner to %I',
    v_audit_owner
  );
end;
$owner$;

revoke all on function public.crm_audit_documents_v1() from public, anon, authenticated;

drop trigger if exists crm_audit_documents_v1 on public.documents;
create trigger crm_audit_documents_v1
after insert or update or delete on public.documents
for each row execute function public.crm_audit_documents_v1();

commit;
