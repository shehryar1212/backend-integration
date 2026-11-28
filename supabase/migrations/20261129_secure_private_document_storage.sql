begin;

do $$
begin
  if to_regprocedure('public.is_org_member(uuid)') is null then
    raise exception 'Expected public.is_org_member(uuid) to exist.';
  end if;

  if to_regclass('public.documents') is null then
    raise exception 'Expected public.documents to exist.';
  end if;

  if to_regclass('storage.objects') is null then
    raise exception 'Expected storage.objects to exist.';
  end if;
end;
$$;

alter table public.documents
  add column if not exists storage_path text;

alter table public.documents enable row level security;

revoke all on table public.documents from public, anon;
grant select, insert on table public.documents to authenticated;
revoke update, delete on table public.documents from authenticated;

drop policy if exists documents_authenticated_workspace_access on public.documents;
create policy documents_authenticated_workspace_access
  on public.documents
  as permissive
  for all
  to authenticated
  using (public.is_org_member(organization_id) is true)
  with check (public.is_org_member(organization_id) is true);

drop policy if exists documents_authenticated_workspace_integrity on public.documents;
create policy documents_authenticated_workspace_integrity
  on public.documents
  as restrictive
  for all
  to authenticated
  using (public.is_org_member(organization_id) is true)
  with check (
    public.is_org_member(organization_id) is true
    and (
      client_id is null
      or exists (
        select 1
        from public.clients as client
        where client.id = documents.client_id
          and client.organization_id = documents.organization_id
      )
    )
    and (
      creator_id is null
      or exists (
        select 1
        from public.creators as creator
        where creator.id = documents.creator_id
          and creator.organization_id = documents.organization_id
      )
    )
    and (
      storage_path is null
      or storage_path like documents.organization_id::text || '/' || documents.id::text || '/%'
    )
  );

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'creator-rights-documents',
  'creator-rights-documents',
  false,
  26214400,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.oasis.opendocument.text',
    'application/rtf',
    'text/rtf',
    'text/plain'
  ]::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists documents_storage_authenticated_select on storage.objects;
create policy documents_storage_authenticated_select
  on storage.objects
  as permissive
  for select
  to authenticated
  using (
    bucket_id = 'creator-rights-documents'
    and exists (
      select 1
      from public.documents as document
      where document.organization_id::text = split_part(storage.objects.name, '/', 1)
        and document.id::text = split_part(storage.objects.name, '/', 2)
        and document.storage_path = storage.objects.name
        and public.is_org_member(document.organization_id) is true
    )
  );

drop policy if exists documents_storage_authenticated_insert on storage.objects;
create policy documents_storage_authenticated_insert
  on storage.objects
  as permissive
  for insert
  to authenticated
  with check (
    bucket_id = 'creator-rights-documents'
    and exists (
      select 1
      from public.documents as document
      where document.organization_id::text = split_part(storage.objects.name, '/', 1)
        and document.id::text = split_part(storage.objects.name, '/', 2)
        and document.storage_path = storage.objects.name
        and public.is_org_member(document.organization_id) is true
    )
  );

drop policy if exists documents_storage_authenticated_delete on storage.objects;
create policy documents_storage_authenticated_delete
  on storage.objects
  as permissive
  for delete
  to authenticated
  using (
    bucket_id = 'creator-rights-documents'
    and exists (
      select 1
      from public.documents as document
      where document.organization_id::text = split_part(storage.objects.name, '/', 1)
        and document.id::text = split_part(storage.objects.name, '/', 2)
        and document.storage_path = storage.objects.name
        and public.is_org_member(document.organization_id) is true
    )
  );

drop policy if exists documents_storage_authenticated_guard on storage.objects;
create policy documents_storage_authenticated_guard
  on storage.objects
  as restrictive
  for all
  to authenticated
  using (
    bucket_id <> 'creator-rights-documents'
    or exists (
      select 1
      from public.documents as document
      where document.organization_id::text = split_part(storage.objects.name, '/', 1)
        and document.id::text = split_part(storage.objects.name, '/', 2)
        and document.storage_path = storage.objects.name
        and public.is_org_member(document.organization_id) is true
    )
  )
  with check (
    bucket_id <> 'creator-rights-documents'
    or exists (
      select 1
      from public.documents as document
      where document.organization_id::text = split_part(storage.objects.name, '/', 1)
        and document.id::text = split_part(storage.objects.name, '/', 2)
        and document.storage_path = storage.objects.name
        and public.is_org_member(document.organization_id) is true
    )
  );

drop policy if exists documents_storage_authenticated_no_update on storage.objects;
create policy documents_storage_authenticated_no_update
  on storage.objects
  as restrictive
  for update
  to authenticated
  using (bucket_id <> 'creator-rights-documents')
  with check (bucket_id <> 'creator-rights-documents');

drop policy if exists documents_storage_anon_guard on storage.objects;
create policy documents_storage_anon_guard
  on storage.objects
  as restrictive
  for all
  to anon
  using (bucket_id <> 'creator-rights-documents')
  with check (bucket_id <> 'creator-rights-documents');

create or replace function public.delete_document_metadata(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_document public.documents%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.'
      using errcode = '42501';
  end if;

  select document.*
    into v_document
    from public.documents as document
   where document.id = p_document_id
   for update;

  if not found or public.is_org_member(v_document.organization_id) is not true then
    raise exception 'Document could not be found in your organization.'
      using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.usage_rights as right_record
     where right_record.organization_id = v_document.organization_id
       and (
         right_record.document_id = p_document_id
         or (
           v_document.file_name is not null
           and right_record.document_name = v_document.file_name
         )
       )
  ) then
    raise exception 'This document is linked to usage rights. Unlink it before deleting.';
  end if;

  if v_document.storage_path is not null
     and exists (
       select 1
         from storage.objects as stored_file
        where stored_file.bucket_id = 'creator-rights-documents'
          and stored_file.name = v_document.storage_path
     ) then
    raise exception 'Remove the stored document file before deleting its metadata.';
  end if;

  delete from public.documents
   where id = p_document_id
     and organization_id = v_document.organization_id;
end;
$function$;

revoke all on function public.delete_document_metadata(uuid) from public, anon;
grant execute on function public.delete_document_metadata(uuid) to authenticated;

commit;
