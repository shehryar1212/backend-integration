drop policy if exists "Organization members can access audit logs" on public.audit_logs;

create policy "Organization members can read audit logs"
on public.audit_logs
for select
to authenticated
using (public.is_org_member(organization_id));

revoke all on table public.audit_logs from public, anon, authenticated;
grant select on table public.audit_logs to authenticated;
