create or replace function public.get_creator_approval_request(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_request public.creator_approval_requests%rowtype;
begin
  if p_token is null or length(p_token) < 64 or length(p_token) > 128 then
    return null;
  end if;

  select *
    into v_request
    from public.creator_approval_requests r
   where r.token_hash = encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'), 'hex')
   limit 1
   for update;

  if not found then
    return null;
  end if;

  if v_request.status = 'pending' and v_request.expires_at <= now() then
    update public.creator_approval_requests
       set status = 'expired'
     where id = v_request.id
       and status = 'pending';
    v_request.status := 'expired';
  end if;

  if v_request.status in ('expired', 'revoked') then
    return jsonb_build_object(
      'creator_name', '',
      'client_name', '',
      'asset_title', '',
      'terms', '{}'::jsonb,
      'status', v_request.status,
      'expires_at', v_request.expires_at,
      'responded_at', v_request.responded_at
    );
  end if;

  return jsonb_build_object(
    'creator_name', v_request.creator_name,
    'client_name', v_request.client_name,
    'asset_title', v_request.asset_title,
    'terms', v_request.terms_snapshot,
    'status', v_request.status,
    'expires_at', v_request.expires_at,
    'responded_at', v_request.responded_at
  );
end;
$function$;
