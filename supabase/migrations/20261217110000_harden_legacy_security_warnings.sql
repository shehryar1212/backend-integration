-- Remove the legacy self-claim path for orphaned workspaces.
-- Workspace creation and invitation acceptance already use guarded SECURITY DEFINER RPCs.
drop policy if exists memberships_restrict_direct_insert on public.memberships;

-- This helper is no longer needed by any client policy or application RPC.
revoke all on function public.is_first_org_membership(uuid) from public, anon, authenticated;
grant execute on function public.is_first_org_membership(uuid) to service_role;

-- This delivery ledger is backend-only. Keep it inaccessible to client roles and
-- make the service-role-only access model explicit to the security linter.
drop policy if exists email_reminder_deliveries_service_role on public.email_reminder_deliveries;
create policy email_reminder_deliveries_service_role
  on public.email_reminder_deliveries
  for all
  to service_role
  using (true)
  with check (true);

notify pgrst, 'reload schema';
