begin;

drop policy if exists campaign_impression_targets_workspace_insert on public.campaign_impression_targets;
create policy campaign_impression_targets_workspace_insert
  on public.campaign_impression_targets for insert to authenticated
  with check (public.can_write_org(organization_id) is true and updated_by = (select auth.uid()));

drop policy if exists campaign_impression_targets_workspace_update on public.campaign_impression_targets;
create policy campaign_impression_targets_workspace_update
  on public.campaign_impression_targets for update to authenticated
  using (public.can_write_org(organization_id) is true)
  with check (public.can_write_org(organization_id) is true and updated_by = (select auth.uid()));

drop policy if exists creator_draft_versions_workspace_insert on public.creator_draft_versions;
create policy creator_draft_versions_workspace_insert
  on public.creator_draft_versions for insert to authenticated
  with check (public.can_write_org(organization_id) is true and submitted_by = (select auth.uid()));

drop policy if exists draft_review_decisions_workspace_insert on public.draft_review_decisions;
create policy draft_review_decisions_workspace_insert
  on public.draft_review_decisions for insert to authenticated
  with check (
    public.can_write_org(organization_id) is true
    and review_stage = 'Agency'
    and decision in ('Approved for Client Review','Changes Requested','Rejected')
    and (reviewer_id is null or reviewer_id = (select auth.uid()))
  );

revoke delete on public.campaign_tasks, public.campaign_issues, public.creator_tasks,
  public.creator_deliverables, public.campaign_impression_targets
  from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;