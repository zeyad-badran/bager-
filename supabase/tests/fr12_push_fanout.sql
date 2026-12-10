-- =============================================================================
-- FR-12 / AT-05: when an order becomes READY, the worker fans the one order.ready event out into
-- exactly one queued delivery per LIVE push subscription of that order: none for a disabled
-- subscription, a revoked or expired session, or another order. READY twice is still one event and
-- one delivery per subscription; unique (outbox_event_id, subscription_id) blocks a second row.
-- An event with no live subscription is finished (done) straight away.
-- Serves:  FR-12, FR-09 (push is per phone), AT-05, AT-11 · blueprint §7.4 · ADR-0004 (fan-out)
-- Setup:   supabase/seed.sql Downtown 03 '7' preparing v2; Downtown 01 '42' new; order 04 ready (seed event).
-- =============================================================================
begin;

select tests.login_as_service_role();
-- Four phones follow order 7, one phone follows order 42.
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-live-1', 'dev-1', 'ip-1');
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-live-2', 'dev-2', 'ip-2');
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-off', 'dev-3', 'ip-3');
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-expired', 'dev-4', 'ip-4');
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-nopush', 'dev-5', 'ip-5');
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-other', 'dev-6', 'ip-6');

select tests.assert_equals('FR-12 four phones of order 7 and one of order 42 subscribe',
  (select string_agg(tests.subscribe(t)::text, ',' order by t)
     from unnest(array['tok-live-1', 'tok-live-2', 'tok-off', 'tok-expired', 'tok-other']) t),
  'true,true,true,true,true');

-- One phone turns notifications off; one session runs out (moved into the past by the database owner).
select public.remove_push_subscription(tests.h('tok-off'));
select tests.logout();
update public.customer_sessions set created_at = now() - interval '7 hours', expires_at = now() - interval '1 hour'
 where token_hash = tests.h('tok-expired');

-- The kitchen marks order 7 READY: one event, nothing sent yet.
select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'ready');
select tests.logout();

select tests.login_as_service_role();
select tests.assert_equals('FR-12 the first batch claims exactly the two live subscriptions of order 7',
  (select count(*)::text from tests.claim_batch()
    where endpoint in ('https://fcm.googleapis.com/fcm/send/tok-live-1', 'https://fcm.googleapis.com/fcm/send/tok-live-2')
      and attempts = 1), '2');
select tests.logout();
select tests.assert_equals('FR-12 exactly two delivery rows exist',
  (select count(*)::text from public.notification_deliveries), '2');

select tests.assert_equals('FR-12 no delivery for the disabled, expired, unsubscribed or other-order phones',
  (select count(*)::text from public.notification_deliveries d
     join public.push_subscriptions p on p.id = d.subscription_id
     join public.customer_sessions s on s.id = p.session_id
    where s.token_hash in (tests.h('tok-off'), tests.h('tok-expired'), tests.h('tok-other'))), '0');
select tests.assert_equals('FR-12 the event of order 7 is fanned out (not pending) and not yet done',
  (select status || '/' || (processed_at is null)::text from public.outbox_events
    where order_id = '30000000-0000-4000-8000-000000000003'), 'fanned_out/true');
select tests.assert_equals('AT-11 every delivery carries the tenant, branch and order of its event',
  (select count(*)::text from public.notification_deliveries d
     join public.outbox_events e on e.id = d.outbox_event_id
    where d.restaurant_id = e.restaurant_id and d.branch_id = e.branch_id and d.order_id = e.order_id), '2');

-- ---- Repeats never create a second delivery ---------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000003');  -- alpha_cashier presses READY again
select tests.assert_raises('AT-05 READY again is refused (ready -> ready)',
  $$ select public.transition_order('30000000-0000-4000-8000-000000000003', 3, 'ready') $$, 'PT422');
select tests.logout();
select tests.login_as_service_role();
select count(*) from tests.claim_batch();  -- a second worker run: the two are leased, nothing new is due
select tests.logout();
select tests.assert_equals('AT-05 still one event and one delivery per live subscription',
  (select count(*)::text from public.outbox_events where order_id = '30000000-0000-4000-8000-000000000003')
  || '/' || (select count(*)::text from public.notification_deliveries), '1/2');

select tests.assert_raises('AT-05 unique (outbox_event_id, subscription_id) blocks a second delivery row',
  $$ insert into public.notification_deliveries (outbox_event_id, subscription_id, order_id, restaurant_id, branch_id)
     select outbox_event_id, subscription_id, order_id, restaurant_id, branch_id
       from public.notification_deliveries limit 1 $$, '23505');

-- Re-running the fan-out on a pending event (as a second worker would) adds nothing either.
update public.outbox_events set status = 'pending' where order_id = '30000000-0000-4000-8000-000000000003';
select tests.login_as_service_role();
select count(*) from tests.claim_batch();
select tests.logout();
select tests.assert_equals('AT-05 a repeated fan-out of the same event inserts no second delivery (IDEMPOTENT)',
  (select count(*)::text from public.notification_deliveries), '2');

-- ---- An event nobody subscribed to is finished at once ----------------------------------
select tests.assert_equals('FR-12 the seed READY event of order 04 (no subscriptions) is done after a batch',
  (select status || '/' || (processed_at is not null)::text from public.outbox_events
    where order_id = '30000000-0000-4000-8000-000000000004'), 'done/true');

rollback;
