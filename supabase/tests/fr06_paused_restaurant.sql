-- =============================================================================
-- FR-06 / FR-10: a paused restaurant takes no new orders (PT423), while everything already open goes
-- on: each status change, the customer's claim and status page, and the READY notification.
-- Turning it on restores new orders at once. Pausing is safe to run twice and keeps its history.
-- Serves:  FR-01, FR-06, FR-08, FR-10, FR-12, FR-14, AT-11 · slice 08a
-- Setup:   supabase/seed.sql Alpha Downtown: order 01 (42, new v1), 03 (7, preparing v2), 04 (15, ready v3)
-- =============================================================================
begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-0000000000f1', 'founder@example.test', 'authenticated', 'authenticated');
insert into private.platform_admins (user_id) values ('00000000-0000-4000-8000-0000000000f1');
select count(*) as orders_before from public.orders \gset

-- ---- Pause, twice --------------------------------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select tests.assert_equals('FR-01 the founder pauses Alpha',
  public.founder_pause_restaurant('10000000-0000-4000-8000-000000000001')::text, 'true');
select tests.assert_equals('FR-01 pausing again changes nothing',
  public.founder_pause_restaurant('10000000-0000-4000-8000-000000000001')::text, 'false');
select tests.assert_equals('FR-01 the list shows since when, for Alpha only',
  (select string_agg((paused_since is not null)::text, ',' order by restaurant_id) from public.founder_list_restaurants()
    where restaurant_id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002')), 'true,false');

-- ---- No new orders, in any branch of Alpha ----------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000001');  -- alpha_owner
select tests.assert_equals('FR-06 a new order is refused with its own code',
  tests.error_of($$ select public.create_manual_order('20000000-0000-4000-8000-000000000001', '900') $$), 'PT423 restaurant is paused');
select tests.assert_equals('FR-06 also in the other branch',
  tests.error_of($$ select public.create_manual_order('20000000-0000-4000-8000-000000000002', '900') $$), 'PT423 restaurant is paused');
select tests.login_as('00000000-0000-4000-8000-000000000011');  -- beta_owner
select tests.assert_equals('AT-11 staff of another restaurant learn nothing about the pause',
  tests.error_of($$ select public.create_manual_order('20000000-0000-4000-8000-000000000001', '900') $$), '42501 branch not found or not permitted');
select tests.assert_equals('AT-02 Beta is not affected',
  (select status::text from public.create_manual_order('20000000-0000-4000-8000-000000000011', '900')), 'new');
select tests.logout();
select tests.assert_equals('FR-06 the refused orders wrote nothing (only Beta''s order is new)',
  (select count(*) from public.orders)::text, (:'orders_before'::int + 1)::text);

-- ---- An inactive branch of a paused restaurant ---------------------------------------------------------
update public.branches set is_active = false where id = '20000000-0000-4000-8000-000000000002';
select tests.login_as('00000000-0000-4000-8000-000000000001');
select tests.assert_equals('FR-06 paused is reported before inactive: switching the branch on would not help',
  tests.error_of($$ select public.create_manual_order('20000000-0000-4000-8000-000000000002', '901') $$), 'PT423 restaurant is paused');
select tests.logout();
update public.branches set is_active = true where id = '20000000-0000-4000-8000-000000000002';

-- ---- Customers still claim, follow and subscribe ----------------------------------------------------------
select tests.login_as_service_role();
select tests.assert_equals('FR-07 the branch page still knows the branch',
  (select restaurant_name from public.get_branch_identity('20000000-0000-4000-8000-000000000001')), 'Alpha Burgers');
select tests.assert_equals('FR-08 an open order can still be claimed',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'pause-token'), 'ok');
select tests.assert_equals('FR-12 and its phone can still subscribe', tests.subscribe('pause-token')::text, 'true');

-- ---- Every status change still works, and READY still sends its event ---------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000003');  -- alpha_cashier
select tests.assert_equals('FR-10 new -> preparing',
  (select status::text from public.transition_order('30000000-0000-4000-8000-000000000001', 1, 'preparing')), 'preparing');
select tests.assert_equals('FR-10 preparing -> ready',
  (select status::text from public.transition_order('30000000-0000-4000-8000-000000000001', 2, 'ready')), 'ready');
select tests.logout();
select tests.assert_equals('FR-12 the READY event is queued as always',
  tests.count_rows($$ select 1 from public.outbox_events where order_id = '30000000-0000-4000-8000-000000000001'
                      and event_type = 'order.ready' $$)::text, '1');
select tests.login_as_service_role();
select tests.assert_equals('FR-12 and the worker still gets the delivery for that phone',
  tests.count_rows($$ select 1 from tests.claim_batch(100) where endpoint like '%/pause-token' $$)::text, '1');
select tests.assert_equals('FR-13 the customer sees READY', tests.customer_status('pause-token'), 'ready/3/false');
select tests.login_as('00000000-0000-4000-8000-000000000003');
select tests.assert_equals('FR-10 ready -> collected',
  (select status::text from public.transition_order('30000000-0000-4000-8000-000000000001', 3, 'collected')), 'collected');
select tests.assert_equals('FR-10 cancelling still works',
  (select status::text from public.transition_order('30000000-0000-4000-8000-000000000003', 2, 'cancelled')), 'cancelled');

-- ---- What server code can ask --------------------------------------------------------------------------------
select tests.assert_equals('FR-06 staff of the restaurant can ask: paused', public.is_restaurant_paused('10000000-0000-4000-8000-000000000001')::text, 'true');
select tests.assert_raises('AT-11 staff cannot call the customer page''s function',
  $$ select public.is_branch_paused('20000000-0000-4000-8000-000000000001') $$, '42501');
select tests.login_as('00000000-0000-4000-8000-000000000011');  -- beta_owner
select tests.assert_equals('AT-11 another tenant gets false, the same as for a made-up id',
  public.is_restaurant_paused('10000000-0000-4000-8000-000000000001') || ',' || public.is_restaurant_paused('10000000-0000-4000-8000-0000000000ff'), 'false,false');
select tests.login_as_anon();
select tests.assert_raises('AT-11 anon cannot ask about a restaurant', $$ select public.is_restaurant_paused('10000000-0000-4000-8000-000000000001') $$, '42501');
select tests.assert_raises('AT-11 anon cannot ask about a branch', $$ select public.is_branch_paused('20000000-0000-4000-8000-000000000001') $$, '42501');
select tests.login_as_service_role();
select tests.assert_raises('AT-11 the service role has no use for the staff function', $$ select public.is_restaurant_paused('10000000-0000-4000-8000-000000000001') $$, '42501');
select tests.assert_equals('FR-07 the branch page: paused, not paused, unknown',
  public.is_branch_paused('20000000-0000-4000-8000-000000000001') || ',' || public.is_branch_paused('20000000-0000-4000-8000-000000000011')
    || ',' || public.is_branch_paused('20000000-0000-4000-8000-0000000000ff'), 'true,false,false');
select tests.logout();
update public.branches set is_active = false where id = '20000000-0000-4000-8000-000000000002';
select tests.login_as_service_role();
select tests.assert_equals('AT-03 an inactive branch answers like an unknown one', public.is_branch_paused('20000000-0000-4000-8000-000000000002')::text, 'false');

-- ---- Turn on, twice ----------------------------------------------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select tests.assert_equals('FR-01 the founder turns Alpha on',
  public.founder_resume_restaurant('10000000-0000-4000-8000-000000000001')::text, 'true');
select tests.assert_equals('FR-01 turning on again changes nothing',
  public.founder_resume_restaurant('10000000-0000-4000-8000-000000000001')::text, 'false');
select tests.login_as('00000000-0000-4000-8000-000000000003');
select tests.assert_equals('FR-06 new orders work again at once',
  (select status::text from public.create_manual_order('20000000-0000-4000-8000-000000000001', '902')), 'new');
select tests.assert_equals('FR-06 and staff see it is on', public.is_restaurant_paused('10000000-0000-4000-8000-000000000001')::text, 'false');

-- ---- A second pause is a second row ----------------------------------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-0000000000f1');
select public.founder_pause_restaurant('10000000-0000-4000-8000-000000000001');
select tests.logout();
select tests.assert_equals('FR-14 both pauses are kept; one is open',
  (select count(*) || '|' || count(resumed_at) || '|' || count(resumed_by) from private.restaurant_pauses
    where restaurant_id = '10000000-0000-4000-8000-000000000001'), '2|1|1');
select tests.assert_raises('FR-01 the table itself allows only one open pause',
  $$ insert into private.restaurant_pauses (restaurant_id, paused_by)
     values ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000f1') $$, '23505');

rollback;
