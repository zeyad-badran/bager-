-- =============================================================================
-- AT-04: several phones follow one order and each can be removed on its own.
-- Two phones see the same status; revoking one leaves the other working; a phone cannot revoke
-- itself, another order's phone or an unknown id (identical answer); the device cap holds and a
-- revoke frees a slot; claiming another order from the same browser ends the old session.
-- Serves:  AT-04, FR-09 · ADR-0006 (device cap is a setting) · slice 03
-- Setup:   supabase/seed.sql Downtown 01 '42' new v1, 03 '7' preparing v2; Beta Mall 11 '42'.
-- =============================================================================
begin;

select tests.login_as_service_role();

-- ---- Two phones, one order -------------------------------------------------------------
select tests.assert_equals('AT-04 phone A and phone B both claim Downtown 42',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-a', 'dev-a', 'ip-a') || ','
  || tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-b', 'dev-b', 'ip-b'), 'ok,ok');
select tests.assert_equals('AT-04 both phones see the same status',
  tests.customer_status('tok-a') || ' ' || tests.customer_status('tok-b'), 'new/1/false new/1/false');

select tests.logout();
update public.orders set status = 'preparing', version = 2 where id = '30000000-0000-4000-8000-000000000001';
select tests.login_as_service_role();
select tests.assert_equals('AT-04 both phones see the change',
  tests.customer_status('tok-a') || ' ' || tests.customer_status('tok-b'), 'preparing/2/false preparing/2/false');

select tests.assert_equals('AT-04 phone A lists two phones, itself flagged once',
  (select count(*) || '/' || count(*) filter (where is_this_device)
     from public.list_customer_devices(tests.h('tok-a'), interval '10 minutes')), '2/1');

-- ---- Refusals are identical ----------------------------------------------------------
select tests.assert_equals('AT-04 a phone cannot revoke itself',
  public.revoke_customer_device(tests.h('tok-a'),
    (select session_id from public.list_customer_devices(tests.h('tok-a'), interval '10 minutes') where is_this_device),
    interval '10 minutes')::text, 'false');

select tests.claim('20000000-0000-4000-8000-000000000011', '42', 'tok-beta', 'dev-x', 'ip-x');
select tests.assert_equals('AT-04 a phone cannot revoke another order''s phone (same answer)',
  public.revoke_customer_device(tests.h('tok-a'),
    (select session_id from public.list_customer_devices(tests.h('tok-beta'), interval '10 minutes')),
    interval '10 minutes')::text, 'false');
select tests.assert_equals('AT-04 a phone cannot revoke an unknown id (same answer)',
  public.revoke_customer_device(tests.h('tok-a'), '40000000-0000-4000-8000-0000000000ff', interval '10 minutes')::text,
  'false');
select tests.assert_equals('AT-04 the other order''s phone still works after the attempt',
  tests.customer_status('tok-beta'), 'new/1/false');
select tests.assert_equals('AT-04 an unknown token cannot revoke anything',
  public.revoke_customer_device(tests.h('tok-nobody'),
    (select session_id from public.list_customer_devices(tests.h('tok-b'), interval '10 minutes') where is_this_device),
    interval '10 minutes')::text, 'false');

-- ---- A removes B; A keeps working ----------------------------------------------------
select tests.assert_equals('AT-04 phone A removes phone B',
  public.revoke_customer_device(tests.h('tok-a'),
    (select session_id from public.list_customer_devices(tests.h('tok-b'), interval '10 minutes') where is_this_device),
    interval '10 minutes')::text, 'true');
select tests.assert_equals('AT-04 phone B stops at once; phone A keeps working',
  tests.customer_status('tok-b') || ' ' || tests.customer_status('tok-a'), 'none preparing/2/false');
select tests.assert_equals('AT-04 the removed phone can no longer list devices',
  (select count(*)::text from public.list_customer_devices(tests.h('tok-b'), interval '10 minutes')), '0');

-- ---- Device cap (5) and a revoke frees a slot -----------------------------------------
select tests.assert_equals('AT-04 four more phones fill the cap of five',
  (select string_agg(tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-cap-' || i,
                                 'dev-cap-' || i, 'ip-cap-' || i), ',' order by i)
     from generate_series(1, 4) as i), 'ok,ok,ok,ok');
select tests.assert_equals('AT-04 the sixth phone is refused with device_cap',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-cap-6', 'dev-cap-6', 'ip-cap-6'), 'device_cap');
select tests.assert_equals('AT-04 the refused phone has no session',
  tests.customer_status('tok-cap-6'), 'none');
select public.revoke_customer_device(tests.h('tok-a'),
  (select session_id from public.list_customer_devices(tests.h('tok-cap-1'), interval '10 minutes') where is_this_device),
  interval '10 minutes');
select tests.assert_equals('AT-04 after a revoke the sixth phone can claim',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-cap-6b', 'dev-cap-6', 'ip-cap-6'), 'ok');
select tests.assert_equals('AT-04 the cap is a parameter: with cap 2 a full order refuses',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-cap-7', 'dev-cap-7', 'ip-cap-7', null, 2), 'device_cap');

-- ---- Leave, then the same browser claims another order -----------------------------------
select tests.assert_equals('AT-04 "stop following on this phone" ends the caller''s own session',
  public.end_customer_session(tests.h('tok-cap-2'))::text || ' ' || tests.customer_status('tok-cap-2'), 'true none');
select tests.assert_equals('AT-04 ending twice is harmless (idempotent)',
  public.end_customer_session(tests.h('tok-cap-2'))::text, 'false');

select tests.assert_equals('AT-04 phone A claims order 7 from the same browser (previous token = tok-a)',
  tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-a2', 'dev-a', 'ip-a', 'tok-a'), 'ok');
select tests.assert_equals('AT-04 ...its old session for 42 has ended; the new one follows 7',
  tests.customer_status('tok-a') || ' ' || tests.customer_status('tok-a2'), 'none preparing/2/false');
select tests.logout();
select tests.assert_equals('AT-04 the old session is marked replaced',
  (select revoked_reason from public.customer_sessions where token_hash = tests.h('tok-a')), 'replaced');
select tests.login_as_service_role();

-- Re-claiming the SAME order from a browser that already follows it does not take a second slot.
select tests.assert_equals('AT-04 order 42 now has 3 live phones (A moved to 7, cap-2 left)',
  (select count(*)::text from public.list_customer_devices(tests.h('tok-cap-3'), interval '10 minutes')), '3');
select tests.assert_equals('AT-04 a phone that follows 42 claims 42 again',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-cap-3b', 'dev-cap-3', 'ip-cap-3', 'tok-cap-3'), 'ok');
select tests.assert_equals('AT-04 ...and the order still has 3 live phones, not 4',
  (select count(*)::text from public.list_customer_devices(tests.h('tok-cap-3b'), interval '10 minutes')), '3');

rollback;
