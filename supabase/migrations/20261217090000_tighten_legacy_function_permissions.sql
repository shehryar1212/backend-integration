create or replace function public.create_organization(org_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  new_org_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if nullif(trim(org_name), '') is null then
    raise exception 'Organization name is required';
  end if;

  insert into public.organizations (name)
  values (trim(org_name))
  returning id into new_org_id;

  insert into public.memberships (organization_id, user_id, role)
  values (new_org_id, auth.uid(), 'owner_admin');

  return new_org_id;
end;
$function$;

revoke all on function public.create_organization(text) from public, anon;
grant execute on function public.create_organization(text) to authenticated;

revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;

revoke all on function public.is_org_member(uuid) from public, anon;
grant execute on function public.is_org_member(uuid) to authenticated, service_role;

drop policy if exists memberships_restrict_direct_insert on public.memberships;
create policy memberships_restrict_direct_insert
  on public.memberships for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and role = 'owner_admin'
    and public.is_first_org_membership(organization_id) is true
  );

notify pgrst, 'reload schema';