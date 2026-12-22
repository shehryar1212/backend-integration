alter table public.usage_rights drop column manual_status;
notify pgrst, 'reload schema';
