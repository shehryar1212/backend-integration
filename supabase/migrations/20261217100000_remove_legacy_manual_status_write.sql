CREATE OR REPLACE FUNCTION public.respond_to_creator_approval_request(p_token text, p_decision text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_request public.creator_approval_requests%rowtype;
  v_proposed_expiration date;
  v_updated_count integer;
  v_previous_right public.usage_rights%rowtype;
begin
  if p_token is null or length(p_token) < 64 or length(p_token) > 128 then
    raise exception 'This approval link is invalid or has expired.';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Choose approve or reject.';
  end if;
  if length(coalesce(p_note, '')) > 2000 then
    raise exception 'The note must be 2,000 characters or fewer.';
  end if;

  select *
    into v_request
    from public.creator_approval_requests
   where token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
   for update;

  if not found or v_request.status <> 'pending' or v_request.expires_at <= now() then
    raise exception 'This approval link is invalid, expired, or has already been answered.';
  end if;

  if p_decision = 'approved'
     and v_request.terms_snapshot->>'approvalType' = 'renewal' then
    v_proposed_expiration := nullif(v_request.terms_snapshot->>'proposedExpirationDate', '')::date;
    if v_proposed_expiration is null then
      raise exception 'The proposed renewal date is missing. Contact the agency.';
    end if;

    select *
      into v_previous_right
      from public.usage_rights
     where id = v_request.usage_right_id
       and organization_id = v_request.organization_id
       and expiration_date = (v_request.terms_snapshot->>'expirationDate')::date
     for update;

    if not found then
      raise exception 'The usage right changed after this renewal request was sent. Ask the agency to send an updated request.';
    end if;

    insert into public.rights_versions (
      organization_id, usage_right_id, snapshot, created_by
    ) values (
      v_previous_right.organization_id,
      v_previous_right.id,
      to_jsonb(v_previous_right),
      v_request.created_by
    );

    update public.usage_rights
       set expiration_date = v_proposed_expiration,           updated_at = now()
     where id = v_request.usage_right_id
       and organization_id = v_request.organization_id;

    get diagnostics v_updated_count = row_count;
    if v_updated_count <> 1 then
      raise exception 'The usage right changed after this renewal request was sent. Ask the agency to send an updated request.';
    end if;
  end if;

  update public.creator_approval_requests
     set status = p_decision,
         response_note = nullif(btrim(p_note), ''),
         responded_at = now()
   where id = v_request.id;

  return jsonb_build_object('status', p_decision, 'responded_at', now());
end;
$function$;

notify pgrst, 'reload schema';