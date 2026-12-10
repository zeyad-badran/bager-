-- =============================================================================
-- AT-07 / FR-12 (sweep): the 10-second pg_cron sweep calls the dispatch-notifications Edge Function only when
-- there is work, so an idle system makes no HTTP calls:
--   * idle (no pending event, nothing due, no expired lease, a recent sweep call): no net.http_post call;
--   * (a) a pending outbox event, (b) a queued or failed delivery that is due, (c) a 'sending' delivery whose lease
--     expired: one call each; a queued/failed delivery that is NOT yet due, or a live lease, makes none;
--   * (d) the idle interval (a setting, default one hour) has passed since the last sweep call: one call, then idle
--     again; a shorter interval set by the owner is honoured;
--   * the check itself failing: the sweep still calls (fail open) and never raises, and READY still commits
--     with its immediate trigger call.
-- plain PostgreSQL: a stand-in net.http_post that counts calls; Supabase: rows added to net.http_request_queue
-- (nothing leaves the database: the test rolls back, and pg_net sends only after commit).
-- Serves:  AT-07, AT-05, FR-12 · ADR-0004 (trigger + pg_net + pg_cron sweep) · owner follow-up on PR #23
-- Setup:   supabase/seed.sql Downtown 01 '7' preparing v2 (…0003), '42' new v1 (…0001); order 04 ready (seed event).
-- =============================================================================
begin;

-- ---- Not configured (plain: no pg_net or Vault; Supabase: no secrets): the sweep neither calls nor records ----
do $$
begin
  if to_regnamespace('net') is not null then
    delete from vault.secrets where name in ('dispatcher_url', 'dispatcher_secret');
  end if;
end
$$;
update private.notification_sweep_state set last_sweep_requested_at = null;
select tests.assert_equals('AT-07 without pg_net, Vault or the secrets the sweep does nothing and records no call',
  coalesce(private.run_notification_sweep(), 'none') || '/' ||
  (select (last_sweep_requested_at is null)::text from private.notification_sweep_state),
  'none/true');

-- ---- A way to count dispatch calls in either mode ---------------------------------------------------
do $$
begin
  if to_regnamespace('net') is null then
    create schema net;
    create schema vault;
    create view vault.decrypted_secrets as
      select 'dispatcher_url'::text as name, 'http://dispatcher.invalid/'::text as decrypted_secret
      union all select 'dispatcher_secret', 'test-only-not-a-secret';
    create table net.test_calls (body jsonb);
    create function net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer)
      returns bigint language sql as $f$ insert into net.test_calls values (body); select 1::bigint $f$;
  else
    delete from vault.secrets where name in ('dispatcher_url', 'dispatcher_secret');
    perform vault.create_secret('http://dispatcher.invalid/functions/v1/dispatch-notifications', 'dispatcher_url');
    perform vault.create_secret('test-only-not-a-secret', 'dispatcher_secret');
  end if;
end
$$;

create function pg_temp.dispatch_calls()
returns bigint
language plpgsql
as $$
declare v bigint;
begin
  if to_regclass('net.test_calls') is not null then
    execute 'select count(*) from net.test_calls' into v;
  else
    execute 'select count(*) from net.http_request_queue' into v;
  end if;
  return v;
end;
$$;

-- Run one sweep; returns '<reason or none>/<calls it made>'.
create function pg_temp.sweep()
returns text
language plpgsql
as $$
declare
  v_before bigint := pg_temp.dispatch_calls();
  v_reason text   := private.run_notification_sweep();
begin
  return coalesce(v_reason, 'none') || '/' || (pg_temp.dispatch_calls() - v_before)::text;
end;
$$;

-- ---- Setup: one phone follows order 7, the order turns READY, a worker leases its delivery -----------
select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-sweep', 'dev-sweep', 'ip-sweep');
select tests.subscribe('tok-sweep');
select tests.logout();

select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'ready');
select tests.logout();

select tests.login_as_service_role();
select count(*) from tests.claim_batch();   -- fans out every pending event (the seed's and this one) and leases
select tests.logout();

-- A sweep call just happened, so the idle interval is not up.
update private.notification_sweep_state set last_sweep_requested_at = now(), idle_call_interval = interval '3600 seconds';

select tests.assert_equals('setup: no pending event, one delivery leased (sending, live lease)',
  (select count(*) from public.outbox_events where status = 'pending')::text || '/' ||
  (select string_agg(status || ':' || (lease_until > now())::text, ',') from public.notification_deliveries),
  '0/sending:true');

-- ---- Idle ---------------------------------------------------------------------------------------------
select tests.assert_equals('AT-07 idle sweep makes no dispatch call', pg_temp.sweep(), 'none/0');

-- ---- (a) a pending outbox event -------------------------------------------------------------------------
update public.outbox_events set status = 'pending', processed_at = null
 where order_id = '30000000-0000-4000-8000-000000000003';
select tests.assert_equals('(a) a pending outbox event makes exactly one call', pg_temp.sweep(), 'pending_event/1');
update public.outbox_events set status = 'fanned_out'
 where order_id = '30000000-0000-4000-8000-000000000003';

-- ---- (c) a 'sending' delivery whose lease expired ----------------------------------------------------------
update private.notification_sweep_state set last_sweep_requested_at = now();
update public.notification_deliveries set lease_until = now() - interval '1 second';
select tests.assert_equals('(c) an expired lease makes exactly one call', pg_temp.sweep(), 'expired_lease/1');

-- ---- (b) queued / failed deliveries: due or not --------------------------------------------------------------
update public.notification_deliveries set status = 'queued', lease_until = null, next_attempt_at = now() + interval '1 hour';
select tests.assert_equals('(b) a queued delivery that is not due yet makes no call', pg_temp.sweep(), 'none/0');
update public.notification_deliveries set next_attempt_at = now() - interval '1 second';
select tests.assert_equals('(b) a queued delivery that is due makes exactly one call', pg_temp.sweep(), 'due_delivery/1');
update public.notification_deliveries set status = 'failed', attempts = 1, last_http_status = 503,
       last_error_code = 'http_503', next_attempt_at = now() + interval '30 seconds';
select tests.assert_equals('(b) a failed delivery waiting for its retry makes no call', pg_temp.sweep(), 'none/0');
update public.notification_deliveries set next_attempt_at = now();
select tests.assert_equals('(b) a failed delivery whose retry is due makes exactly one call', pg_temp.sweep(), 'due_delivery/1');
update public.notification_deliveries set status = 'dead';
select tests.assert_equals('a dead delivery is no work', pg_temp.sweep(), 'none/0');

-- ---- (d) the idle interval ------------------------------------------------------------------------------
update private.notification_sweep_state set last_sweep_requested_at = now() - interval '3600 seconds';
select tests.assert_equals('(d) an hour after the last sweep call, one call (so purge_push_data runs)',
  pg_temp.sweep(), 'idle_interval/1');
select tests.assert_equals('(d) the call is recorded: the next idle sweep makes none', pg_temp.sweep(), 'none/0');
update private.notification_sweep_state set last_sweep_requested_at = now() - interval '59 minutes';
select tests.assert_equals('(d) 59 minutes is not yet an hour', pg_temp.sweep(), 'none/0');
update private.notification_sweep_state set idle_call_interval = interval '5 minutes';
select tests.assert_equals('(d) the interval is a setting: 5 minutes set by the owner is honoured',
  pg_temp.sweep(), 'idle_interval/1');
select tests.assert_equals('(d) the default interval matches PUSH_SETTINGS.idleSweepIntervalSeconds (3600)',
  (select column_default from information_schema.columns
    where table_schema = 'private' and table_name = 'notification_sweep_state' and column_name = 'idle_call_interval'),
  '''01:00:00''::interval');

-- ---- The check fails: the sweep still calls and never raises; READY still commits ---------------------------
alter table private.notification_sweep_state rename to notification_sweep_state_hidden;
select tests.assert_equals('AT-07 a failing check: the sweep calls anyway (fail open) and does not raise',
  pg_temp.sweep(), 'check_failed/1');

create temp table ready_calls as select pg_temp.dispatch_calls() as before;
select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000001', 1, 'preparing');
select public.transition_order('30000000-0000-4000-8000-000000000001', 2, 'ready');
select tests.logout();
select tests.assert_equals('AT-07 with the sweep check broken, READY commits and its trigger still calls at once',
  (select status::text from public.orders where id = '30000000-0000-4000-8000-000000000001') || '/' ||
  (pg_temp.dispatch_calls() - (select before from ready_calls))::text,
  'ready/1');

rollback;
