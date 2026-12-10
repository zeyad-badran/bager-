-- =============================================================================
-- FR-09 (push half): when a phone stops following an order, its push subscription stops too.
-- A device removed by another phone, a session ended by itself and a session replaced by a new
-- claim each disable that session's subscription (reason revoked); the customer turning
-- notifications off disables it with reason customer. A disabled subscription gets no delivery.
-- Serves:  FR-09, FR-12, AT-04, AT-08 · ADR-0006 (sessions per phone) · slice 06 item 1.4
-- Setup:   supabase/seed.sql Downtown 01 '42' new, 03 '7' preparing v2.
-- =============================================================================
begin;

select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-' || p, 'dev-' || p, 'ip-' || p)
  from unnest(array['keeper', 'removed', 'ended', 'moved', 'off']) p;
select tests.subscribe('tok-' || p) from unnest(array['keeper', 'removed', 'ended', 'moved', 'off']) p;

select public.revoke_customer_device(tests.h('tok-keeper'),
  (select session_id from public.list_customer_devices(tests.h('tok-removed'), interval '10 minutes') where is_this_device),
  interval '10 minutes');
select public.end_customer_session(tests.h('tok-ended'));
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-moved-2', 'dev-moved', 'ip-moved', 'tok-moved');
select tests.assert_equals('FR-09 turning notifications off answers true, and again true (IDEMPOTENT)',
  public.remove_push_subscription(tests.h('tok-off'))::text || ',' || public.remove_push_subscription(tests.h('tok-off'))::text,
  'true,true');
select tests.logout();

select tests.assert_equals('FR-09 removed, ended and replaced phones are disabled as revoked; the switch-off as customer',
  (select string_agg(p || ':' || coalesce((tests.subscription_of('tok-' || p)).disabled_reason, 'live'), ',' order by p)
     from unnest(array['keeper', 'removed', 'ended', 'moved', 'off']) p),
  'ended:revoked,keeper:live,moved:revoked,off:customer,removed:revoked');

select tests.login_as('00000000-0000-4000-8000-000000000004');
select public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'ready');
select tests.logout();
select tests.login_as_service_role();
select tests.assert_equals('FR-09 only the phone that still follows the order gets a delivery',
  (select string_agg(endpoint, ',') from tests.claim_batch()), 'https://fcm.googleapis.com/fcm/send/tok-keeper');
select tests.logout();

rollback;
