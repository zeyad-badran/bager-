-- =============================================================================
-- Ticket reuse (AT-03, blueprint §5.2): a claim binds to the order INSTANCE. A number reused
-- after COLLECTED opens only the new order; a session of the old order cannot read the new one;
-- a claim made before the reuse stops resolving once its order closed longer than the grace period.
-- Serves:  AT-03, FR-08, FR-13 · ADR-0006 "claim bound to the order instance" · slice 03
-- Setup:   supabase/seed.sql Downtown: 02 '7' collected 160 min ago, 03 '7' preparing v2,
--          04 '15' ready v3.
-- =============================================================================
begin;

-- ---- A reused number opens only the new (open) order --------------------------------
select tests.login_as_service_role();
select tests.assert_equals('AT-03 claiming 7 succeeds although an old 7 exists',
  tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-seven'), 'ok');
select tests.assert_equals('AT-03 ...and follows the NEW order 03 (preparing v2), not the collected 02',
  tests.customer_status('tok-seven'), 'preparing/2/false');
select tests.logout();
select tests.assert_equals('AT-03 the session row points at order 03',
  (select right(order_id::text, 2) from public.customer_sessions where token_hash = tests.h('tok-seven')), '03');

-- ---- A session of the old order cannot read the new one -----------------------------
-- (Made directly: it stands for a phone that claimed 02 three hours ago, before the reuse.)
insert into public.customer_sessions (restaurant_id, branch_id, order_id, token_hash, created_at, expires_at)
values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
        '30000000-0000-4000-8000-000000000002', tests.h('tok-old-seven'),
        now() - interval '3 hours', now() + interval '3 hours');
select tests.login_as_service_role();
select tests.assert_equals('AT-03 the old order''s session does not resolve (closed 160 min ago, past the grace period)',
  tests.customer_status('tok-old-seven'), 'none');
select tests.assert_equals('AT-03 ...and never shows the new order''s status',
  (select count(*)::text from public.get_customer_order(tests.h('tok-old-seven'), interval '1 day')
    where version = 2 and status = 'preparing'), '0');

-- ---- A claim made before the reuse ends after close + grace ---------------------------
select tests.assert_equals('AT-03 a phone claims 15 while it is ready',
  tests.claim('20000000-0000-4000-8000-000000000001', '15', 'tok-fifteen'), 'ok');
select tests.logout();
-- Staff collected 15 eleven minutes ago (the grace period is 10 minutes) ...
update public.orders set status = 'collected', version = 4, closed_at = now() - interval '11 minutes'
 where id = '30000000-0000-4000-8000-000000000004';
-- ... and a new order reuses 15.
insert into public.orders (id, restaurant_id, branch_id, ticket_number, status)
values ('30000000-0000-4000-8000-0000000000b1', '10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001', '15', 'new');
select tests.login_as_service_role();
select tests.assert_equals('AT-03 the pre-reuse claim stops resolving after its order closed + grace',
  tests.customer_status('tok-fifteen'), 'none');
select tests.assert_equals('AT-03 a fresh claim of 15 follows the new order (new v1)',
  tests.claim('20000000-0000-4000-8000-000000000001', '15', 'tok-fifteen-new')
    || ' ' || tests.customer_status('tok-fifteen-new'), 'ok new/1/false');
select tests.assert_equals('AT-03 the old token still does not see the new order',
  tests.customer_status('tok-fifteen'), 'none');

rollback;
