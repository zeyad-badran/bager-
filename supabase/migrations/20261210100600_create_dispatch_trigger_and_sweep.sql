-- =============================================================================
-- Purpose:      Start the dispatch-notifications Edge Function (1) the moment an outbox event is
--               committed, through an AFTER INSERT trigger and pg_net, and (2) every 10 seconds, through a
--               pg_cron sweep (retries, missed triggers, expired leases, purge).
-- Serves:       FR-12, AT-07 (a notification problem never blocks READY), AT-05 · blueprint §7.4
--               · ADR-0004 (Accepted: trigger + pg_net + Edge Function + pg_cron sweep) · slice 06a item 1.5
-- Depends on:   20261210100100 (outbox_events), Supabase's pg_net, pg_cron and Vault WHEN AVAILABLE
-- Not included: the Edge Function itself; the secrets (created by the owner / database step in Vault:
--               dispatcher_url, dispatcher_secret — never in this repo).
-- Rollback:     forward-only; undo by writing a new migration (cron.unschedule + drop trigger).
-- =============================================================================

-- SUPABASE-ONLY, SAFE EVERYWHERE:
--   * The trigger and the request function are created in every database. At run time they do nothing unless
--     pg_net (schema net) and Vault (vault.decrypted_secrets) exist AND both secrets are set. Plain PostgreSQL
--     (DB_MODE=plain, CI) therefore runs every migration and test with the trigger present and inert.
--   * pg_net and pg_cron are enabled here only if the server offers them; the cron job is scheduled only when
--     pg_cron is there. Nothing in this file fails on a database without them.
--   * AT-07: everything inside the request function is wrapped. Any error (missing extension, bad secret, pg_net
--     failure) is noted with its SQLSTATE only and swallowed, so READY always commits. pg_net only queues the
--     request; it is sent after COMMIT, so a rolled-back READY sends nothing.
--   * SECURITY: the shared secret travels only in the x-dispatch-secret header, never in the body or a log line.
--     The sweep interval ('10 seconds') must match PUSH_SETTINGS.sweepIntervalSeconds (a unit test compares them).

create function private.request_notification_dispatch(p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- How long pg_net waits for the Edge Function's answer. The function keeps running on its own after that;
  -- this only bounds pg_net's bookkeeping, not the dispatch.
  c_timeout_ms constant integer := 5000;
  v_url     text;
  v_secret  text;
begin
  begin
    if to_regnamespace('net') is null or to_regclass('vault.decrypted_secrets') is null then
      return;
    end if;

    execute $q$
      select max(decrypted_secret) filter (where name = 'dispatcher_url'),
             max(decrypted_secret) filter (where name = 'dispatcher_secret')
        from vault.decrypted_secrets
       where name in ('dispatcher_url', 'dispatcher_secret')
    $q$ into v_url, v_secret;

    if v_url is null or v_secret is null then
      return;
    end if;

    execute 'select net.http_post(url := $1, body := $2, params := $3, headers := $4, timeout_milliseconds := $5)'
      using v_url,
            jsonb_build_object('reason', p_reason),
            '{}'::jsonb,
            jsonb_build_object('content-type', 'application/json', 'x-dispatch-secret', v_secret),
            c_timeout_ms;
  exception when others then
    -- AT-07: never block READY. The SQLSTATE only: no URL, secret or row data.
    raise warning 'notification dispatch request not queued (%)', sqlstate;
  end;
end;
$$;

comment on function private.request_notification_dispatch(text) is
  'Queues one HTTP call to the dispatch-notifications Edge Function through pg_net (URL and shared secret from Vault). Does nothing without pg_net, Vault or the secrets; never raises (AT-07).';

create function private.request_dispatch_on_outbox_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.request_notification_dispatch('outbox');
  return null;  -- AFTER trigger: return value is ignored
end;
$$;

comment on function private.request_dispatch_on_outbox_insert() is
  'Trigger: a new outbox event (READY) asks the Edge Function to dispatch now (ADR-0004 step 1).';

revoke all on function private.request_notification_dispatch(text) from public, anon, authenticated, service_role;
revoke all on function private.request_dispatch_on_outbox_insert() from public, anon, authenticated, service_role;

create trigger outbox_events_request_dispatch
  after insert on public.outbox_events
  for each row execute function private.request_dispatch_on_outbox_insert();

-- ---------------------------------------------------------------------------
-- Extensions and the sweep job, only where the server offers them (Supabase). Dynamic SQL so that plain
-- PostgreSQL never has to parse a reference to cron.* or net.*.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    execute 'create extension if not exists pg_net with schema extensions';
  end if;

  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron with schema pg_catalog';
  end if;

  if to_regnamespace('cron') is not null then
    -- IDEMPOTENT: replace a job of the same name instead of adding a second one.
    execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'dispatch-notifications-sweep' $q$;
    execute $q$ select cron.schedule('dispatch-notifications-sweep', '10 seconds',
                                     'select private.request_notification_dispatch(''sweep'')') $q$;
  end if;
end
$$;
