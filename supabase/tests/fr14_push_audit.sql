-- =============================================================================
-- FR-14 (push): subscribing, replacing and disabling a subscription each leave an audit row with
-- ids and an event name only: never the endpoint, keys or ticket number. Deliveries are operational
-- rows and are not audited.
-- Serves:  FR-14, FR-12 · blueprint §14.2 (data minimisation) · slice 06 item 1.1
-- Setup:   supabase/seed.sql Downtown 03 '7' preparing.
-- =============================================================================
begin;

select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-a', 'dev-a', 'ip-a');
select tests.subscribe('tok-a');
select tests.subscribe('tok-a', 'https://web.push.apple.com/QK1');
select public.remove_push_subscription(tests.h('tok-a'));
select tests.logout();

select tests.assert_equals('FR-14 insert, replace and disable each wrote one audit row for the subscription',
  (select string_agg(x, ',' order by x) from (
     select a.action || ':' || coalesce(a.details ->> 'event', '-') || coalesce(':' || (a.details ->> 'reason'), '') as x
     from public.audit_logs a where a.entity_table = 'push_subscriptions'
      and a.entity_id = (tests.subscription_of('tok-a')).id) rows_in_one_transaction),
  'INSERT:-,UPDATE:push_subscription_disabled:customer,UPDATE:push_subscription_replaced');
select tests.assert_equals('FR-14 the audit rows carry the tenant and branch of the order',
  (select count(*)::text from public.audit_logs a where a.entity_table = 'push_subscriptions'
      and a.entity_id = (tests.subscription_of('tok-a')).id
      and a.restaurant_id = '10000000-0000-4000-8000-000000000001'
      and a.branch_id = '20000000-0000-4000-8000-000000000001'), '3');
select tests.assert_equals('FR-14 no audit row contains an endpoint, a key or the ticket number',
  (select count(*)::text from public.audit_logs a where a.entity_table = 'push_subscriptions'
      and (a.details::text like '%https%' or a.details::text like '%' || tests.p256dh('tok-a') || '%'
           or a.details::text like '%' || tests.auth_secret('tok-a') || '%' or a.details ? 'ticket_number')), '0');

rollback;
