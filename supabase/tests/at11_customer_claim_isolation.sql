-- =============================================================================
-- AT-11 (customer claim extension): browsers and staff cannot call the customer functions or
-- read customer_sessions / claim_attempts; the server's service role reaches the tables only
-- through the functions; a session can never resolve an order of another tenant.
-- Serves:  AT-11, AT-02, FR-08, FR-09 · ADR-0006 "customers never read tables directly" · slice 03
-- Setup:   supabase/seed.sql (Alpha: restaurant 01, Downtown branch 01, order 01 '42';
--          Beta: restaurant 02, Mall branch 11, order 11 '42')
-- =============================================================================
begin;

-- A claim per tenant, so there is something to try to read.
select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-alpha', 'dev-a', 'ip-a');
select tests.claim('20000000-0000-4000-8000-000000000011', '42', 'tok-beta', 'dev-b', 'ip-b');

-- ---- Anonymous visitors (browsers) -------------------------------------------------------
select tests.login_as_anon();
select tests.assert_raises('AT-11 anon cannot call get_branch_identity',
  $$ select * from public.get_branch_identity('20000000-0000-4000-8000-000000000001') $$, '42501');
select tests.assert_raises('AT-11 anon cannot call claim_order',
  $$ select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-anon') $$, '42501');
select tests.assert_raises('AT-11 anon cannot call get_customer_order',
  $$ select * from public.get_customer_order(tests.h('tok-alpha'), interval '10 minutes') $$, '42501');
select tests.assert_raises('AT-11 anon cannot call list_customer_devices',
  $$ select * from public.list_customer_devices(tests.h('tok-alpha'), interval '10 minutes') $$, '42501');
select tests.assert_raises('AT-11 anon cannot call revoke_customer_device',
  $$ select public.revoke_customer_device(tests.h('tok-alpha'), gen_random_uuid(), interval '10 minutes') $$, '42501');
select tests.assert_raises('AT-11 anon cannot call end_customer_session',
  $$ select public.end_customer_session(tests.h('tok-alpha')) $$, '42501');
select tests.assert_raises('AT-11 anon cannot read customer_sessions',
  $$ select 1 from public.customer_sessions $$, '42501');
select tests.assert_raises('AT-11 anon cannot read claim_attempts',
  $$ select 1 from public.claim_attempts $$, '42501');

-- ---- Signed-in staff (tenant A owner) ------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000001');  -- alpha_owner
select tests.assert_raises('AT-11 staff cannot call claim_order',
  $$ select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-staff') $$, '42501');
select tests.assert_raises('AT-11 staff cannot call get_customer_order',
  $$ select * from public.get_customer_order(tests.h('tok-beta'), interval '10 minutes') $$, '42501');
select tests.assert_raises('AT-11 staff cannot call get_branch_identity',
  $$ select * from public.get_branch_identity('20000000-0000-4000-8000-000000000011') $$, '42501');
select tests.assert_raises('AT-11 staff cannot call list/revoke/end',
  $$ select * from public.list_customer_devices(tests.h('tok-beta'), interval '10 minutes') $$, '42501');
select tests.assert_raises('AT-11 a tenant-A staff user cannot read customer_sessions (tenant B''s included)',
  $$ select 1 from public.customer_sessions where restaurant_id = '10000000-0000-4000-8000-000000000002' $$, '42501');
select tests.assert_raises('AT-11 a tenant-A staff user cannot read claim_attempts',
  $$ select 1 from public.claim_attempts $$, '42501');

-- ---- The server's service role: functions yes, tables no ------------------------------------
select tests.login_as_service_role();
select tests.assert_raises('AT-11 service_role cannot read customer_sessions directly',
  $$ select 1 from public.customer_sessions $$, '42501');
select tests.assert_raises('AT-11 service_role cannot write customer_sessions directly',
  $$ update public.customer_sessions set revoked_at = null $$, '42501');
select tests.assert_raises('AT-11 service_role cannot read claim_attempts directly',
  $$ select 1 from public.claim_attempts $$, '42501');
select tests.assert_raises('AT-11 service_role cannot call the private session helper',
  $$ select * from private.live_customer_session(tests.h('tok-alpha'), interval '10 minutes') $$, '42501');

-- ---- A session resolves only its own tenant's order ----------------------------------------
select tests.assert_equals('AT-11 Alpha''s token resolves Alpha''s order only',
  (select restaurant_name || '/' || branch_name from public.get_customer_order(tests.h('tok-alpha'), interval '10 minutes')),
  'Alpha Burgers/Alpha Downtown');
select tests.assert_equals('AT-11 Beta''s token resolves Beta''s order only',
  (select restaurant_name || '/' || branch_name from public.get_customer_order(tests.h('tok-beta'), interval '10 minutes')),
  'Beta Cafe/Beta Mall');
select tests.assert_equals('AT-11 Alpha''s device list never includes Beta''s phone',
  (select count(*)::text from public.list_customer_devices(tests.h('tok-alpha'), interval '10 minutes')), '1');

-- The composite FK makes a cross-tenant session impossible even for code with full table rights.
select tests.logout();
select tests.assert_raises('AT-11 a session linking Alpha''s restaurant to Beta''s order is rejected (composite FK)',
  $$ insert into public.customer_sessions (restaurant_id, branch_id, order_id, token_hash, expires_at)
     values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000011',
             '30000000-0000-4000-8000-000000000011', tests.h('tok-cross'), now() + interval '1 hour') $$, '23503');
select tests.assert_raises('AT-11 ...and so is a session pointing at an order of another branch',
  $$ insert into public.customer_sessions (restaurant_id, branch_id, order_id, token_hash, expires_at)
     values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002',
             '30000000-0000-4000-8000-000000000001', tests.h('tok-cross-2'), now() + interval '1 hour') $$, '23503');
select tests.assert_raises('AT-11 a raw (non-32-byte) token can never be stored as token_hash',
  $$ insert into public.customer_sessions (restaurant_id, branch_id, order_id, token_hash, expires_at)
     values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
             '30000000-0000-4000-8000-000000000001', convert_to('raw-token', 'UTF8'), now() + interval '1 hour') $$, '23514');

-- ---- Branch identity: unknown and inactive give the same empty answer -----------------------
select tests.login_as_service_role();
select tests.assert_equals('FR-07 an active branch returns its names, zone and locale',
  (select restaurant_name || '|' || branch_name || '|' || time_zone || '|' || locale
     from public.get_branch_identity('20000000-0000-4000-8000-000000000001')),
  'Alpha Burgers|Alpha Downtown|Asia/Amman|ar');
select tests.logout();
update public.branches set is_active = false where id = '20000000-0000-4000-8000-000000000002';
select tests.login_as_service_role();
select tests.assert_equals('FR-07 an inactive branch and an unknown id both return no row',
  (select count(*) from public.get_branch_identity('20000000-0000-4000-8000-000000000002'))::text || '/'
  || (select count(*) from public.get_branch_identity('20000000-0000-4000-8000-0000000000ff'))::text, '0/0');

rollback;
