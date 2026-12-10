-- =============================================================================
-- AT-07 / FR-12: every outcome of one send attempt leads to the right delivery state.
--   accepted (2xx)        -> accepted; the subscription's last_accepted_at is set (never "delivered")
--   retry (429/5xx/net)   -> failed, next_attempt_at in the future (the given back-off), lease cleared
--   gone (404/410)        -> dead and the subscription disabled with reason gone
--   rejected (SSRF guard) -> dead and the subscription disabled with reason rejected
--   permanent (other 4xx) -> dead, subscription kept
--   attempts exhausted    -> dead even for a retryable answer
-- Also: a lease that ran out is claimed again; a stale delivery (older than the push TTL) is not sent;
-- the event is done once every delivery is final; a late answer for a finished delivery changes nothing.
-- Serves:  AT-07, FR-12, AT-05 · blueprint §7.4, §10.3 · ADR-0004 (rules from the spike, re-implemented)
-- Setup:   supabase/seed.sql Downtown 03 '7' preparing v2.
-- =============================================================================
begin;

select tests.login_as_service_role();
-- Seven phones: above the default cap of 5, so this test passes a cap of 10 (a setting, ADR-0006).
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-' || p, 'dev-' || p, 'ip-' || p, null, 10)
  from unnest(array['ok', 'retry', 'gone', 'rejected', 'perm', 'exhaust', 'lease']) p;
select tests.subscribe('tok-' || p)
  from unnest(array['ok', 'retry', 'gone', 'rejected', 'perm', 'exhaust', 'lease']) p;
select tests.logout();

select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'ready');
select tests.logout();

-- A temp table of "which delivery belongs to which phone", read as the owner.
-- (Only the function's own output is used: a query cannot see rows its function call changed in the same statement.)
create temp table d on commit drop as
  select replace(c.endpoint, 'https://fcm.googleapis.com/fcm/send/tok-', '') as phone, c.delivery_id, c.attempts
    from public.claim_notification_batch(20, 60, 6, 600) c;
grant select on d to service_role;  -- the test reads it again while acting as the server

select tests.assert_equals('AT-07 seven deliveries are claimed: status sending, attempt 1, lease set',
  (select count(*)::text from public.notification_deliveries
    where status = 'sending' and attempts = 1 and lease_until > now()), '7');

select tests.login_as_service_role();
select tests.assert_equals('AT-07 the worker functions answer for each path',
  (select public.complete_notification_delivery(delivery_id, 201)::text from d where phone = 'ok') || ',' ||
  (select public.fail_notification_delivery(delivery_id, 'retry', 503, 'http_503', 4000, 6) from d where phone = 'retry') || ',' ||
  (select public.fail_notification_delivery(delivery_id, 'gone', 410, 'http_410', null, 6) from d where phone = 'gone') || ',' ||
  (select public.fail_notification_delivery(delivery_id, 'rejected', null, 'endpoint_rejected', null, 6) from d where phone = 'rejected') || ',' ||
  (select public.fail_notification_delivery(delivery_id, 'permanent', 400, 'http_400', null, 6) from d where phone = 'perm') || ',' ||
  (select public.fail_notification_delivery(delivery_id, 'retry', null, 'network', 2000, 1) from d where phone = 'exhaust'),
  'true,failed,dead,dead,dead,dead');
select tests.logout();

select tests.assert_equals('AT-07 accepted: status, accepted_at, HTTP status; the subscription records last_accepted_at',
  (select nd.status || '/' || (nd.accepted_at is not null) || '/' || nd.last_http_status || '/' || (p.last_accepted_at is not null)
           || '/' || (nd.lease_until is null)
     from d join public.notification_deliveries nd on nd.id = d.delivery_id
     join public.push_subscriptions p on p.id = nd.subscription_id where d.phone = 'ok'),
  'accepted/true/201/true/true');
select tests.assert_equals('AT-07 retry: failed, next attempt about 4 s later, lease cleared, code kept (no message)',
  (select nd.status || '/' || (nd.next_attempt_at between now() + interval '3.9 seconds' and now() + interval '4.1 seconds')
           || '/' || (nd.lease_until is null) || '/' || nd.last_error_code || '/' || nd.last_http_status
     from d join public.notification_deliveries nd on nd.id = d.delivery_id where d.phone = 'retry'),
  'failed/true/true/http_503/503');
select tests.assert_equals('AT-07 404/410: dead, and the subscription is disabled as gone',
  (select nd.status || '/' || p.disabled_reason || '/' || (p.disabled_at is not null)
     from d join public.notification_deliveries nd on nd.id = d.delivery_id
     join public.push_subscriptions p on p.id = nd.subscription_id where d.phone = 'gone'),
  'dead/gone/true');
select tests.assert_equals('AT-07 SSRF refusal: dead, and the subscription is disabled as rejected',
  (select nd.status || '/' || p.disabled_reason
     from d join public.notification_deliveries nd on nd.id = d.delivery_id
     join public.push_subscriptions p on p.id = nd.subscription_id where d.phone = 'rejected'),
  'dead/rejected');
select tests.assert_equals('AT-07 other 4xx: dead, the subscription stays live',
  (select nd.status || '/' || (p.disabled_at is null)
     from d join public.notification_deliveries nd on nd.id = d.delivery_id
     join public.push_subscriptions p on p.id = nd.subscription_id where d.phone = 'perm'),
  'dead/true');
select tests.assert_equals('AT-07 a retryable answer after the last attempt is dead (no endless retry)',
  (select nd.status from d join public.notification_deliveries nd on nd.id = d.delivery_id where d.phone = 'exhaust'),
  'dead');

-- ---- A late answer for a finished delivery changes nothing --------------------------------
select tests.login_as_service_role();
select tests.assert_equals('AT-07 completing or failing a delivery that is not sending is ignored',
  (select public.complete_notification_delivery(delivery_id, 201)::text from d where phone = 'perm') || ',' ||
  (select public.fail_notification_delivery(delivery_id, 'gone', 410, 'http_410', null, 6) from d where phone = 'ok'),
  'false,ignored');
select tests.logout();
select tests.assert_equals('AT-07 the accepted delivery and its subscription are untouched by the late 410',
  (select nd.status || '/' || (p.disabled_at is null)
     from d join public.notification_deliveries nd on nd.id = d.delivery_id
     join public.push_subscriptions p on p.id = nd.subscription_id where d.phone = 'ok'),
  'accepted/true');

-- ---- Lease expiry and retry timing --------------------------------------------------------
select tests.login_as_service_role();
select tests.assert_equals('AT-07 nothing is due yet: the retry waits, the lease has not run out',
  (select count(*)::text from tests.claim_batch()), '0');
select tests.logout();

-- The worker holding 'lease' died; its lease runs out. The retry's back-off passes.
update public.notification_deliveries set lease_until = now() - interval '1 second'
 where id = (select delivery_id from d where phone = 'lease');
update public.notification_deliveries set next_attempt_at = now() - interval '1 second'
 where id = (select delivery_id from d where phone = 'retry');

select tests.login_as_service_role();
select tests.assert_equals('AT-07 the expired lease and the due retry are claimed again, attempt 2',
  (select string_agg(replace(endpoint, 'https://fcm.googleapis.com/fcm/send/tok-', '') || ':' || attempts, ',' order by endpoint)
     from tests.claim_batch()),
  'lease:2,retry:2');
select tests.assert_equals('AT-07 the retried delivery is accepted on the second attempt',
  (select public.complete_notification_delivery(delivery_id, 201)::text from d where phone = 'retry'), 'true');
select tests.logout();

select tests.assert_equals('AT-07 the event is not done while one delivery is still sending',
  (select status from public.outbox_events where order_id = '30000000-0000-4000-8000-000000000003'), 'fanned_out');

-- ---- A stale delivery is not sent ----------------------------------------------------------
-- The event is older than the push TTL (600 s) by the time the lease runs out again.
update public.outbox_events set created_at = now() - interval '11 minutes'
 where order_id = '30000000-0000-4000-8000-000000000003';
update public.notification_deliveries set lease_until = now() - interval '1 second'
 where id = (select delivery_id from d where phone = 'lease');
select tests.login_as_service_role();
select tests.assert_equals('AT-07 a delivery older than the push TTL is not claimed for sending',
  (select count(*)::text from tests.claim_batch()), '0');
select tests.logout();
select tests.assert_equals('AT-07 it is dead with the code expired, and the event is now done',
  (select nd.status || '/' || nd.last_error_code from d join public.notification_deliveries nd on nd.id = d.delivery_id
    where d.phone = 'lease')
  || '/' || (select status || '/' || (processed_at is not null) from public.outbox_events
              where order_id = '30000000-0000-4000-8000-000000000003'),
  'dead/expired/done/true');

select tests.assert_equals('AT-07 the order itself stayed READY through every failure',
  (select status::text from public.orders where id = '30000000-0000-4000-8000-000000000003'), 'ready');

rollback;
