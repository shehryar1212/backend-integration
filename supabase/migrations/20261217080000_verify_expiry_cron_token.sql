create or replace function public.verify_expiry_cron_token(p_token text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, vault
as $function$
  select p_token is not null and exists (
    select 1
      from vault.decrypted_secrets
     where name = 'service_role_key'
       and decrypted_secret = p_token
  );
$function$;

revoke all on function public.verify_expiry_cron_token(text) from public, anon, authenticated;
grant execute on function public.verify_expiry_cron_token(text) to service_role;
notify pgrst, 'reload schema';