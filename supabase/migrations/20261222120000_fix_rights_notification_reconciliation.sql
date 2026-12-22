create or replace function public.reconcile_usage_right_notifications(p_organization_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_user_id uuid;
  v_now timestamptz;
  v_today date;
  v_expiring_window_days integer;
  v_events jsonb;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication is required to reconcile notifications.';
  end if;

  if p_organization_id is null
     or not public.is_org_member(p_organization_id) then
    raise exception 'Organization access is denied.';
  end if;

  v_now := clock_timestamp();
  v_today := (v_now at time zone 'UTC')::date;

  select coalesce(settings.expiring_soon_window_days, 30)
    into v_expiring_window_days
    from public.workspace_settings as settings
   where settings.organization_id = p_organization_id;
  if not found or v_expiring_window_days is null then
    v_expiring_window_days := 30;
  end if;

  with eligible_rights as (
    select
      right_row.id,
      right_row.expiration_date,
      right_row.start_date,
      asset.title as asset_title,
      client.brand_name,
      case
        when right_row.expiration_date < v_today then 'expired'
        when exists (
          select 1
            from public.creator_approval_requests as approval
           where approval.organization_id = right_row.organization_id
             and approval.usage_right_id = right_row.id
             and approval.status = 'pending'
             and (approval.expires_at is null or approval.expires_at > v_now)
        ) then 'pending_approval'
        when right_row.start_date > v_today then null
        when right_row.expiration_date <= v_today + v_expiring_window_days
          then 'expiring_soon'
        else null
      end as category
    from public.usage_rights as right_row
    join public.content_assets as asset
      on asset.id = right_row.content_asset_id
     and asset.organization_id = right_row.organization_id
     and asset.creator_id = right_row.creator_id
     and (asset.client_id is null or asset.client_id = right_row.client_id)
    join public.clients as client
      on client.id = right_row.client_id
     and client.organization_id = right_row.organization_id
    where right_row.organization_id = p_organization_id
      and right_row.creator_id is not null
      and right_row.content_asset_id is not null
      and right_row.client_id is not null
      and nullif(btrim(right_row.permission_type), '') is not null
      and cardinality(right_row.allowed_platforms) > 0
      and right_row.allowed_platforms <@ array[
        'Instagram', 'TikTok', 'YouTube', 'Meta Ads', 'Website', 'Email'
      ]::text[]
      and cardinality(right_row.usage_types) > 0
      and right_row.usage_types <@ array[
        'organic', 'paid advertising', 'website', 'email', 'other'
      ]::text[]
      and right_row.territory in (
        'United States',
        'United Kingdom',
        'Australia',
        'US & UK',
        'US, UK & Australia',
        'Worldwide'
      )
      and right_row.start_date is not null
      and right_row.expiration_date is not null
      and right_row.expiration_date >= right_row.start_date
      and (
        nullif(btrim(right_row.permission_evidence), '') is not null
        or right_row.document_id is not null
      )
      and (
        right_row.document_id is null
        or exists (
          select 1
            from public.documents as document
           where document.id = right_row.document_id
             and document.organization_id = right_row.organization_id
        )
      )
      and exists (
        select 1
          from public.creators as creator
         where creator.id = right_row.creator_id
           and creator.organization_id = right_row.organization_id
      )
  ),
  event_rows as (
    select
      eligible.id,
      eligible.expiration_date,
      eligible.category,
      'usage-right:' || eligible.id::text || ':' || eligible.category as event_key,
      case eligible.category
        when 'expired' then 'Expired: ' || eligible.asset_title
        when 'expiring_soon' then 'Expiring in '
          || (eligible.expiration_date - v_today)::text
          || 'd: ' || eligible.asset_title
        when 'pending_approval' then 'Pending approval: ' || eligible.asset_title
      end as title,
      case eligible.category
        when 'expired' then
          eligible.brand_name || ' license expired on '
          || to_char(eligible.expiration_date, 'YYYY-MM-DD')
          || '. Pause paid placements.'
        when 'expiring_soon' then
          eligible.brand_name || ' permission ends '
          || to_char(eligible.expiration_date, 'YYYY-MM-DD') || '.'
        when 'pending_approval' then
          'Creator approval is pending for ' || eligible.brand_name
          || '. Confirm approval before campaign launch.'
      end as message
    from eligible_rights as eligible
    where eligible.category is not null
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'usage_right_id', event_rows.id,
        'category', event_rows.category,
        'event_key', event_rows.event_key,
        'title', event_rows.title,
        'message', event_rows.message
      )
      order by event_rows.expiration_date, event_rows.id
    ),
    '[]'::jsonb
  )
    into v_events
    from event_rows;

  update public.notifications as notification
     set resolved_at = v_now,
         updated_at = v_now
   where notification.organization_id = p_organization_id
     and notification.user_id = v_user_id
     and notification.event_key like 'usage-right:%'
     and notification.resolved_at is null
     and not exists (
       select 1
         from jsonb_to_recordset(v_events) as desired(event_key text)
        where desired.event_key = notification.event_key
     );

  insert into public.notifications as current_notification (
    organization_id, user_id, usage_right_id, title, message,
    notification_type, category, is_read, read_at, resolved_at,
    event_key, created_at, last_occurrence_at, updated_at
  )
  select
    p_organization_id,
    v_user_id,
    notification_event.usage_right_id,
    notification_event.title,
    notification_event.message,
    notification_event.category,
    notification_event.category,
    false,
    null,
    null,
    notification_event.event_key,
    v_now,
    v_now,
    v_now
  from jsonb_to_recordset(v_events) as notification_event(
    usage_right_id uuid,
    category text,
    event_key text,
    title text,
    message text
  )
  on conflict (organization_id, user_id, event_key)
  do update
     set usage_right_id = excluded.usage_right_id,
         title = excluded.title,
         message = excluded.message,
         notification_type = excluded.notification_type,
         category = excluded.category,
         is_read = case
           when current_notification.resolved_at is not null then false
           else current_notification.is_read
         end,
         read_at = case
           when current_notification.resolved_at is not null then null
           else current_notification.read_at
         end,
         resolved_at = null,
         last_occurrence_at = case
           when current_notification.resolved_at is not null then v_now
           else current_notification.last_occurrence_at
         end,
         updated_at = v_now;
end;
$function$;
