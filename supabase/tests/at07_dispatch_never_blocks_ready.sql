-- =============================================================================
-- AT-07 (dispatch trigger): a notification problem never blocks READY.
--   * plain PostgreSQL (no pg_net, no Vault): transition_order() to READY commits; the trigger does nothing.
--   * a failing call (plain mode: a stand-in net.http_post that raises): READY still commits.
--   * Supabase (pg_net and Vault present) without the dispatcher secrets: READY commits, no request queued.
--   * Supabase with the secrets: READY commits and exactly one request is queued (sent only after commit;
--     this test rolls back, so nothing leaves the database).
-- Serves:  AT-07, AT-05, FR-12 · blueprint §7.4 · ADR-0004 (trigger + pg_net, Accepted)
-- Setup:   supabase/seed.sql Downtown 03 '7' preparing v2, Downtown 01 '42' new v1.
-- =============================================================================
begin;

select tests.assert_equals('AT-07 the after-insert dispatch trigger exists on outbox_events in every mode',
  (select count(*)::text from pg_trigger
    where tgrelid = 'public.outbox_events'::regclass and tgname = 'outbox_events_request_dispatch'), '1');

do $$
declare
  v_supabase boolean := to_regnamespace('net') is not null and to_regclass('vault.decrypted_secrets') is not null;
  v_before   bigint;
  v_after    bigint;
begin
  if not v_supabase then
    -- ---- Plain PostgreSQL: extensions absent --------------------------------------------------
    perform tests.login_as('00000000-0000-4000-8000-000000000004');
    perform public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'ready');
    perform tests.logout();
    perform tests.assert_equals('AT-07 (extensions absent) READY commits and its event exists',
      (select status::text || '/' || (select count(*) from public.outbox_events e where e.order_id = o.id)
         from public.orders o where o.id = '30000000-0000-4000-8000-000000000003'), 'ready/1');

    -- ---- Plain PostgreSQL: a stand-in pg_net and Vault where the call itself fails -----------
    create schema net;
    create schema vault;
    create view vault.decrypted_secrets as
      select 'dispatcher_url'::text as name, 'http://dispatcher.invalid/'::text as decrypted_secret
      union all select 'dispatcher_secret', 'test-only-not-a-secret';
    create function net.http_post(url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds integer)
      returns bigint language plpgsql as $f$ begin raise exception 'simulated pg_net failure'; end $f$;
    perform tests.login_as('00000000-0000-4000-8000-000000000004');
    perform public.transition_order('30000000-0000-4000-8000-000000000001', 1, 'preparing');
    perform public.transition_order('30000000-0000-4000-8000-000000000001', 2, 'ready');
    perform tests.logout();
    perform tests.assert_equals('AT-07 (the dispatch call fails) READY still commits with its one event',
      (select status::text || '/' || (select count(*) from public.outbox_events e where e.order_id = o.id)
         from public.orders o where o.id = '30000000-0000-4000-8000-000000000001'), 'ready/1');
  else
    -- ---- Supabase: no secrets in Vault -> nothing is requested --------------------------------
    delete from vault.secrets where name in ('dispatcher_url', 'dispatcher_secret');
    select count(*) into v_before from net.http_request_queue;
    perform tests.login_as('00000000-0000-4000-8000-000000000004');
    perform public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'ready');
    perform tests.logout();
    select count(*) into v_after from net.http_request_queue;
    perform tests.assert_equals('AT-07 (no dispatcher secrets) READY commits and no HTTP request is queued',
      (select status::text from public.orders where id = '30000000-0000-4000-8000-000000000003') || '/' || (v_after - v_before)::text,
      'ready/0');

    -- ---- Supabase: secrets present -> exactly one request, READY commits ------------------------
    perform vault.create_secret('http://dispatcher.invalid/functions/v1/dispatch-notifications', 'dispatcher_url');
    perform vault.create_secret('test-only-not-a-secret', 'dispatcher_secret');
    select count(*) into v_before from net.http_request_queue;
    perform tests.login_as('00000000-0000-4000-8000-000000000004');
    perform public.transition_order('30000000-0000-4000-8000-000000000001', 1, 'preparing');
    perform public.transition_order('30000000-0000-4000-8000-000000000001', 2, 'ready');
    perform tests.logout();
    select count(*) into v_after from net.http_request_queue;
    perform tests.assert_equals('AT-07 (secrets present) READY commits and exactly one dispatch request is queued',
      (select status::text from public.orders where id = '30000000-0000-4000-8000-000000000001') || '/' || (v_after - v_before)::text,
      'ready/1');
    perform tests.assert_equals('AT-07 the request carries the secret only in the x-dispatch-secret header, not in the body',
      (select (headers ->> 'x-dispatch-secret' = 'test-only-not-a-secret')::text || '/' || (convert_from(body, 'UTF8') not like '%test-only%')::text
         from net.http_request_queue order by id desc limit 1), 'true/true');
  end if;
end
$$;

rollback;
