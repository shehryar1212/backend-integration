create or replace function public.prevent_spark_code_delete()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  raise exception 'Spark Code authorization records cannot be deleted. Revoke the authorization to preserve its history.'
    using errcode = '23503';
end;
$$;

revoke execute on function public.prevent_spark_code_delete() from public, anon, authenticated, service_role;

drop trigger if exists spark_codes_prevent_delete on public.spark_codes;
create trigger spark_codes_prevent_delete
before delete on public.spark_codes
for each row
execute function public.prevent_spark_code_delete();
