create or replace function public.enforce_workflow_status_transition()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
declare
  v_allowed boolean := false;
begin
  if tg_table_name = 'creator_deliverables' then
    if old.final_content_asset_id is null
       and new.final_content_asset_id is not null
       and old.status = 'Approved' then
      new.status := 'Final Submitted';
    end if;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if tg_table_name = 'campaign_creator_assignments' then
    v_allowed := case old.status
      when 'Draft' then new.status in ('Invited','Cancelled')
      when 'Invited' then new.status in ('Pending Response','Withdrawn','Cancelled')
      when 'Pending Response' then new.status in ('Accepted','Declined','Withdrawn','Cancelled')
      when 'Accepted' then new.status in ('Completed','Withdrawn','Cancelled')
      when 'Declined' then new.status in ('Invited','Cancelled')
      when 'Withdrawn' then new.status in ('Invited','Cancelled')
      else false end;
  elsif tg_table_name = 'creator_contracts' then
    v_allowed := case old.status
      when 'Draft' then new.status in ('Sent','Cancelled')
      when 'Sent' then new.status in ('Viewed','Pending Signature','Signed','Rejected','Expired','Cancelled','Superseded')
      when 'Viewed' then new.status in ('Pending Signature','Signed','Rejected','Expired','Cancelled','Superseded')
      when 'Pending Signature' then new.status in ('Signed','Rejected','Expired','Cancelled','Superseded')
      else false end;
  elsif tg_table_name = 'creator_deliverables' then
    v_allowed := case old.status
      when 'Not Started' then new.status in ('In Progress')
      when 'In Progress' then new.status in ('Draft Submitted')
      when 'Draft Submitted' then new.status in ('Under Review')
      when 'Under Review' then new.status in ('Awaiting Client Review','Changes Requested','Rejected')
      when 'Awaiting Client Review' then new.status in ('Approved','Changes Requested','Rejected')
      when 'Changes Requested' then new.status in ('In Progress','Draft Submitted')
      when 'Rejected' then new.status in ('In Progress')
      when 'Approved' then new.status in ('Final Submitted','Changes Requested','Rejected')
      when 'Final Submitted' then new.status in ('Completed')
      else false end;
  end if;

  if not v_allowed then
    raise exception 'Invalid workflow transition on %: % -> %', tg_table_name, old.status, new.status
      using errcode = '23514';
  end if;

  if tg_table_name = 'creator_deliverables' then
    if new.status in ('Awaiting Client Review','Approved','Changes Requested','Rejected') then
      if not exists (
        select 1
          from public.creator_draft_versions dv
          join public.draft_review_decisions rd
            on rd.organization_id = dv.organization_id
           and rd.draft_version_id = dv.id
         where dv.organization_id = new.organization_id
           and dv.deliverable_id = new.id
           and dv.id = (
             select latest.id from public.creator_draft_versions latest
              where latest.organization_id = new.organization_id
                and latest.deliverable_id = new.id
              order by latest.version_number desc limit 1
           )
           and (
             (new.status = 'Awaiting Client Review' and rd.review_stage = 'Agency' and rd.decision = 'Approved for Client Review')
             or (new.status = 'Approved' and rd.review_stage = 'Client' and rd.decision = 'Approved')
             or (new.status = 'Changes Requested' and rd.decision = 'Changes Requested')
             or (new.status = 'Rejected' and rd.decision = 'Rejected')
           )
      ) then
        raise exception 'This deliverable status must come from a review decision for its latest draft version.';
      end if;
    end if;

    if new.status = 'Final Submitted' and new.final_content_asset_id is null then
      raise exception 'Link the approved final content asset before marking this deliverable as final submitted.';
    end if;
    if new.status = 'Completed' and (old.status <> 'Final Submitted' or new.final_content_asset_id is null) then
      raise exception 'A deliverable can only be completed after final content has been submitted.';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$function$;

notify pgrst, 'reload schema';