-- Requires pg_cron, pg_net, and two Supabase Vault secrets:
--   project_url      = https://<your-project-ref>.supabase.co
--   service_role_key = your Supabase service_role JWT (never use the publishable/anon key)
-- Create those secrets in Supabase Dashboard -> Database -> Vault before running this.
-- Runs daily at 09:00 UTC. Re-running this statement updates the named job.

select cron.schedule(
  'send-email-expiry-reminders',
  '0 9 * * *',
  $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
        || '/functions/v1/send-expiry-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'),
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 10000
    ) as request_id;
  $job$
);
