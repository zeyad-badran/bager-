-- =============================================================================
-- FR-13 closing: COLLECTED and CANCELLED end the claim after the grace period. Inside the
-- grace period the status read shows the terminal state with ended = true; after it the session
-- no longer resolves (the same empty answer as an unknown token), for status, devices and revoke.
-- Expired sessions stop too. last_seen_at is written at most once a minute.
-- Serves:  FR-13, FR-08, AT-03 (claim ends when the order closes), AT-08 (open-page half)
--          · ADR-0006, ADR-0007 · slice 03
-- Setup:   supabase/seed.sql Downtown 01 '42' new v1, 03 '7' preparing v2.
-- =============================================================================
begin;

select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-collect', 'dev-1', 'ip-1');
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-collect-2', 'dev-2', 'ip-2');
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-cancel', 'dev-3', 'ip-3');

-- ---- The read returns only the customer's own order fields ---------------------------
select tests.assert_equals('FR-13 the status read carries ticket, names, zone, locale and session expiry',
  (select ticket_number || '|' || restaurant_name || '|' || branch_name || '|' || time_zone || '|' || locale
          || '|' || (ready_at is null) || '|' || (session_expires_at > now() + interval '5 hours')
     from public.get_customer_order(tests.h('tok-collect'), interval '10 minutes')),
  '42|Alpha Burgers|Alpha Downtown|Asia/Amman|ar|true|true');

-- ---- Within the grace period: terminal state, ended = true --------------------------
select tests.logout();
update public.orders set status = 'ready', version = 3, ready_at = now() - interval '6 minutes'
 where id = '30000000-0000-4000-8000-000000000001';
update public.orders set status = 'collected', version = 4, closed_at = now() - interval '5 minutes'
 where id = '30000000-0000-4000-8000-000000000001';
update public.orders set status = 'cancelled', version = 3, closed_at = now() - interval '5 minutes'
 where id = '30000000-0000-4000-8000-000000000003';
select tests.login_as_service_role();

select tests.assert_equals('FR-13 COLLECTED 5 minutes ago still shows, with ended = true',
  tests.customer_status('tok-collect'), 'collected/4/true');
select tests.assert_equals('FR-13 CANCELLED 5 minutes ago still shows, with ended = true',
  tests.customer_status('tok-cancel'), 'cancelled/3/true');
select tests.assert_equals('FR-13 ready_at is still reported after collection',
  (select (ready_at = now() - interval '6 minutes')::text
     from public.get_customer_order(tests.h('tok-collect'), interval '10 minutes')), 'true');

-- ---- After the grace period: nothing resolves ------------------------------------------
select tests.logout();
update public.orders set closed_at = now() - interval '10 minutes 1 second'
 where id in ('30000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000003');
select tests.login_as_service_role();

select tests.assert_equals('FR-13 COLLECTED past the grace period: the session no longer resolves',
  tests.customer_status('tok-collect'), 'none');
select tests.assert_equals('FR-13 CANCELLED past the grace period: the session no longer resolves',
  tests.customer_status('tok-cancel'), 'none');
select tests.assert_equals('FR-13 the grace period is a parameter (15 minutes still shows it)',
  tests.customer_status('tok-collect', interval '15 minutes'), 'collected/4/true');
select tests.assert_equals('FR-13 the device list is empty after the grace period',
  (select count(*)::text from public.list_customer_devices(tests.h('tok-collect'), interval '10 minutes')), '0');
select tests.assert_equals('FR-13 revoking is refused after the grace period',
  public.revoke_customer_device(tests.h('tok-collect'),
    (select session_id from public.list_customer_devices(tests.h('tok-collect-2'), interval '1 hour') where is_this_device),
    interval '10 minutes')::text, 'false');

-- ---- Expiry ---------------------------------------------------------------------------
select tests.claim('20000000-0000-4000-8000-000000000011', '42', 'tok-expire', 'dev-4', 'ip-4');
select tests.logout();
update public.customer_sessions set created_at = now() - interval '7 hours', expires_at = now() - interval '1 second'
 where token_hash = tests.h('tok-expire');
select tests.login_as_service_role();
select tests.assert_equals('FR-13 an expired session no longer resolves',
  tests.customer_status('tok-expire'), 'none');

-- ---- last_seen_at: at most one write a minute ---------------------------------------------
select tests.claim('20000000-0000-4000-8000-000000000011', '42', 'tok-seen', 'dev-5', 'ip-5');
select tests.logout();
update public.customer_sessions set last_seen_at = now() - interval '30 seconds' where token_hash = tests.h('tok-seen');
select tests.login_as_service_role();
select tests.customer_status('tok-seen');
select tests.logout();
select tests.assert_equals('FR-13 a read 30 s after the last one does not write last_seen_at',
  (select (last_seen_at = now() - interval '30 seconds')::text from public.customer_sessions
    where token_hash = tests.h('tok-seen')), 'true');
update public.customer_sessions set last_seen_at = now() - interval '2 minutes' where token_hash = tests.h('tok-seen');
select tests.login_as_service_role();
select tests.customer_status('tok-seen');
select tests.logout();
select tests.assert_equals('FR-13 a read 2 minutes after the last one updates last_seen_at',
  (select (last_seen_at = now())::text from public.customer_sessions where token_hash = tests.h('tok-seen')), 'true');

rollback;
