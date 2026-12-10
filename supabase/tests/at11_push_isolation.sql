-- =============================================================================
-- AT-11 (push data): a subscription can never point at another tenant, branch, order or session;
-- no API role can read or write push_subscriptions or notification_deliveries; only the server's
-- service role can call the push functions. save_push_subscription() refuses, identically, an
-- unknown or ended session and a closed order, and refuses any endpoint that is not https on an
-- allowed push-service host (no IP literal, port, credentials or look-alike host).
-- Serves:  AT-11, FR-12, FR-09 · blueprint §14 · ADR-0004 (SSRF guard), ADR-0006 (sessions per phone)
-- Setup:   supabase/seed.sql Downtown 01 '42' new, 03 '7' preparing, 02 '7' collected; Beta Mall 11 '42'.
-- =============================================================================
begin;

select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-alpha', 'dev-a', 'ip-a');
select tests.claim('20000000-0000-4000-8000-000000000011', '42', 'tok-beta', 'dev-b', 'ip-b');
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-seven', 'dev-c', 'ip-c');
select tests.assert_equals('AT-11 a live phone subscribes; re-subscribing replaces its own row (one per session)',
  tests.subscribe('tok-alpha')::text || ',' ||
  tests.subscribe('tok-alpha', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'ar')::text, 'true,true');
select tests.logout();
select tests.assert_equals('AT-11 still one subscription row after the second subscribe',
  (select count(*)::text from public.push_subscriptions), '1');
select tests.assert_equals('AT-11 the replacement keeps one row with the new endpoint and locale',
  (select endpoint || '/' || locale from tests.subscription_of('tok-alpha')),
  'https://updates.push.services.mozilla.com/wpush/v2/abc/ar');

-- ---- The composite keys refuse cross-tenant, cross-branch and cross-order links ---------------
select tests.assert_raises('AT-11 a subscription cannot pair an Alpha session with a Beta order',
  $$ insert into public.push_subscriptions (restaurant_id, branch_id, order_id, session_id, endpoint, p256dh, auth, locale)
     select '10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000011',
            '30000000-0000-4000-8000-000000000011', s.id, 'https://fcm.googleapis.com/x', tests.p256dh('x'), tests.auth_secret('x'), 'en'
       from public.customer_sessions s where s.token_hash = tests.h('tok-seven') $$, '23503');
select tests.assert_raises('AT-11 a subscription cannot name another branch of the same tenant',
  $$ insert into public.push_subscriptions (restaurant_id, branch_id, order_id, session_id, endpoint, p256dh, auth, locale)
     select s.restaurant_id, '20000000-0000-4000-8000-000000000002', s.order_id, s.id,
            'https://fcm.googleapis.com/x', tests.p256dh('x'), tests.auth_secret('x'), 'en'
       from public.customer_sessions s where s.token_hash = tests.h('tok-seven') $$, '23503');
select tests.assert_raises('AT-11 a subscription cannot pair a session with another order of the same branch',
  $$ insert into public.push_subscriptions (restaurant_id, branch_id, order_id, session_id, endpoint, p256dh, auth, locale)
     select s.restaurant_id, s.branch_id, '30000000-0000-4000-8000-000000000001', s.id,
            'https://fcm.googleapis.com/x', tests.p256dh('x'), tests.auth_secret('x'), 'en'
       from public.customer_sessions s where s.token_hash = tests.h('tok-seven') $$, '23503');

-- ---- Endpoint and key checks (table level, whoever writes) -------------------------------------
create temp table bad_endpoint (label text, endpoint text) on commit drop;
insert into bad_endpoint values
  ('plain http',            'http://fcm.googleapis.com/fcm/send/x'),
  ('IP literal',            'https://142.250.1.1/fcm/send/x'),
  ('a port',                'https://fcm.googleapis.com:8443/fcm/send/x'),
  ('credentials',           'https://user:pw@fcm.googleapis.com/fcm/send/x'),
  ('look-alike suffix',     'https://fcm.googleapis.com.evil.test/fcm/send/x'),
  ('look-alike prefix',     'https://evilfcm.googleapis.com/fcm/send/x'),
  ('two-label subdomain',   'https://a.b.notify.windows.com/w/x'),
  ('bare wildcard suffix',  'https://notify.windows.com/w/x'),
  ('upper-case host',       'https://FCM.googleapis.com/fcm/send/x'),
  ('too long',              'https://fcm.googleapis.com/' || repeat('a', 2030));
select tests.assert_raises('AT-11 the table refuses an endpoint with ' || label,
  format($f$ insert into public.push_subscriptions (restaurant_id, branch_id, order_id, session_id, endpoint, p256dh, auth, locale)
     select s.restaurant_id, s.branch_id, s.order_id, s.id, %L, tests.p256dh('x'), tests.auth_secret('x'), 'en'
       from public.customer_sessions s where s.token_hash = tests.h('tok-seven') $f$, endpoint), '23514')
  from bad_endpoint order by label;

select tests.assert_equals('AT-11 the four push services are accepted, including a one-label Windows subdomain',
  (select string_agg(private.is_push_endpoint_allowed(e, tests.push_hosts())::text, ',' order by e)
     from unnest(array['https://fcm.googleapis.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a',
                       'https://web.push.apple.com/QK1', 'https://wns2-par02p.notify.windows.com/w/?token=a']) e),
  'true,true,true,true');
select tests.assert_raises('AT-11 a malformed browser key is refused',
  $$ insert into public.push_subscriptions (restaurant_id, branch_id, order_id, session_id, endpoint, p256dh, auth, locale)
     select s.restaurant_id, s.branch_id, s.order_id, s.id, 'https://fcm.googleapis.com/x', 'short', tests.auth_secret('x'), 'en'
       from public.customer_sessions s where s.token_hash = tests.h('tok-seven') $$, '23514');
select tests.assert_raises('AT-11 an unknown locale is refused',
  $$ insert into public.push_subscriptions (restaurant_id, branch_id, order_id, session_id, endpoint, p256dh, auth, locale)
     select s.restaurant_id, s.branch_id, s.order_id, s.id, 'https://fcm.googleapis.com/x', tests.p256dh('x'), tests.auth_secret('x'), 'fr'
       from public.customer_sessions s where s.token_hash = tests.h('tok-seven') $$, '23514');

-- ---- save_push_subscription refusals are all the same false -----------------------------------
select tests.login_as_service_role();
select tests.assert_equals('AT-11 save refuses (false) an unknown token, an off-allowlist host, and a host the caller did not allow',
  tests.subscribe('tok-nobody')::text || ',' ||
  tests.subscribe('tok-seven', 'https://push.evil.test/x')::text || ',' ||
  public.save_push_subscription(tests.h('tok-seven'), 'https://fcm.googleapis.com/fcm/send/x',
    tests.p256dh('x'), tests.auth_secret('x'), 'en', array['web.push.apple.com'])::text, 'false,false,false');
select public.end_customer_session(tests.h('tok-beta'));
select tests.assert_equals('AT-11 save refuses (false) a session that has ended',
  tests.subscribe('tok-beta')::text, 'false');
select tests.logout();
select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'cancelled');
select tests.logout();
select tests.login_as_service_role();
select tests.assert_equals('AT-11 save refuses (false) an order that is closed',
  tests.subscribe('tok-seven')::text, 'false');
select tests.assert_equals('AT-11 has_push_subscription is true for the live subscriber, false otherwise',
  public.has_push_subscription(tests.h('tok-alpha'))::text || ',' || public.has_push_subscription(tests.h('tok-nobody'))::text,
  'true,false');
select tests.logout();

-- ---- No API role reads or writes the tables; only service_role calls the functions -----------
select tests.assert_equals('AT-11 anon, authenticated and service_role have no table privilege on push data',
  (select count(*)::text from unnest(array['anon', 'authenticated', 'service_role']) r,
          unnest(array['public.push_subscriptions', 'public.notification_deliveries']) t
    where has_table_privilege(r, t, 'select,insert,update,delete')), '0');
select tests.assert_equals('AT-11 neither table has an RLS policy, and RLS is on',
  (select count(*)::text from pg_policies where tablename in ('push_subscriptions', 'notification_deliveries'))
  || '/' || (select bool_and(relrowsecurity)::text from pg_class
              where oid in ('public.push_subscriptions'::regclass, 'public.notification_deliveries'::regclass)), '0/true');
select tests.assert_equals('AT-11 anon and authenticated cannot execute any push or worker function; service_role can',
  (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
          unnest(array['anon', 'authenticated']) r
    where n.nspname = 'public'
      and p.proname in ('save_push_subscription', 'remove_push_subscription', 'has_push_subscription',
                        'claim_notification_batch', 'complete_notification_delivery', 'fail_notification_delivery', 'purge_push_data')
      and has_function_privilege(r, p.oid, 'execute'))
  || '/' ||
  (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('save_push_subscription', 'remove_push_subscription', 'has_push_subscription',
                        'claim_notification_batch', 'complete_notification_delivery', 'fail_notification_delivery', 'purge_push_data')
      and has_function_privilege('service_role', p.oid, 'execute')), '0/7');

select tests.login_as('00000000-0000-4000-8000-000000000001');  -- alpha_owner, a signed-in staff member
select tests.assert_raises('AT-11 a signed-in owner cannot read push subscriptions',
  $$ select * from public.push_subscriptions $$, '42501');
select tests.assert_raises('AT-11 a signed-in owner cannot claim a worker batch',
  $$ select * from public.claim_notification_batch(20, 60, 6, 600) $$, '42501');
select tests.logout();
select tests.login_as_anon();
select tests.assert_raises('AT-11 an anonymous visitor cannot read deliveries',
  $$ select * from public.notification_deliveries $$, '42501');
select tests.logout();

rollback;
