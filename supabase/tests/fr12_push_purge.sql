-- =============================================================================
-- FR-12 / blueprint §14.2 (data minimisation): purge_push_data() deletes subscriptions and deliveries
-- of orders closed longer ago than the setting, and nothing else. It also disables subscriptions that
-- can no longer be used (order closed: order_closed; session expired: expired), so no endpoint is kept live.
-- Serves:  FR-12, FR-14 · blueprint §14.2 · slice 06 item 1.4 (purge_push_data)
-- Setup:   supabase/seed.sql Downtown 01 '42' new, 03 '7' preparing v2.
-- =============================================================================
begin;

select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-old', 'dev-1', 'ip-1');
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-open', 'dev-2', 'ip-2');
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-stale', 'dev-3', 'ip-3');
select tests.subscribe(t) from unnest(array['tok-old', 'tok-open', 'tok-stale']) t;
select tests.logout();

-- Order 7: READY, one delivery, then collected long ago.
select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'ready');
select tests.logout();
select tests.login_as_service_role();
select count(*) from tests.claim_batch();
select tests.logout();
select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000003', 3, 'collected');
select tests.logout();
-- Move the close 25 hours into the past (the database owner; the purge setting is 24 h).
update public.orders set closed_at = now() - interval '25 hours', ready_at = now() - interval '26 hours',
                         created_at = now() - interval '27 hours'
 where id = '30000000-0000-4000-8000-000000000003';
-- One session of the open order 42 has expired.
update public.customer_sessions set created_at = now() - interval '7 hours', expires_at = now() - interval '1 hour'
 where token_hash = tests.h('tok-stale');

select tests.login_as_service_role();
select tests.assert_equals('FR-12 purge deletes one subscription and one delivery of the long-closed order',
  (select subscriptions_deleted || '/' || deliveries_deleted || '/' || subscriptions_disabled
     from public.purge_push_data(86400)), '1/1/1');
select tests.logout();

select tests.assert_equals('FR-12 the closed order''s push data is gone; the open order''s rows stay',
  (select count(*)::text from public.push_subscriptions where order_id = '30000000-0000-4000-8000-000000000003')
  || '/' || (select count(*)::text from public.notification_deliveries)
  || '/' || (select count(*)::text from public.push_subscriptions where order_id = '30000000-0000-4000-8000-000000000001'),
  '0/0/2');
select tests.assert_equals('FR-12 the expired session''s subscription is disabled as expired; the live one stays live',
  coalesce((tests.subscription_of('tok-stale')).disabled_reason, 'live') || ',' ||
  coalesce((tests.subscription_of('tok-open')).disabled_reason, 'live'), 'expired,live');

-- A recently closed order keeps its rows (only disabled) until the setting has passed.
select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000001', 1, 'cancelled');
select tests.logout();
select tests.login_as_service_role();
select tests.assert_equals('FR-12 a just-closed order: nothing deleted, one live subscription disabled',
  (select subscriptions_deleted || '/' || deliveries_deleted || '/' || subscriptions_disabled
     from public.purge_push_data(86400)), '0/0/1');
select tests.logout();
select tests.assert_equals('FR-12 the open order''s subscription is now disabled as order_closed',
  coalesce((tests.subscription_of('tok-open')).disabled_reason, 'live'), 'order_closed');

rollback;
