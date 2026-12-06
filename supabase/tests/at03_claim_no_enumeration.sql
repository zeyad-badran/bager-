-- =============================================================================
-- AT-03: claiming with branch + order number never reveals whether a number exists.
-- Unknown number, wrong branch, unknown branch, inactive branch, closed order and two open
-- orders with the same number all give the IDENTICAL failure row. Rate limits refuse the 11th
-- attempt per IP and per device and the 301st per branch, whatever the number; old attempts
-- are pruned.
-- Serves:  AT-03, FR-08 · ADR-0006 safeguards · slice 03
-- Setup:   supabase/seed.sql orders: Downtown 01 '42' new, 02 '7' collected, 03 '7' preparing,
--          05 '16' cancelled; Airport 06 '42' new; Beta Old Town has no orders.
-- =============================================================================
begin;

select tests.login_as_service_role();

-- ---- Success, for contrast ------------------------------------------------------------
select tests.assert_equals('AT-03 a real open order claims (Downtown, 42)',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-ok', 'dev-a', 'ip-a'), 'ok');
select tests.assert_equals('AT-03 the number is matched trimmed and case-insensitively',
  tests.claim('20000000-0000-4000-8000-000000000001', '  42 ', 'tok-ok-2', 'dev-a', 'ip-a'), 'ok');

-- ---- Every failure is the same row ---------------------------------------------------
select tests.assert_equals('AT-03 unknown number -> failed',
  tests.claim('20000000-0000-4000-8000-000000000001', '999', 'tok-f1', 'dev-b', 'ip-b'), 'failed');
select tests.assert_equals('AT-03 wrong branch (Beta Old Town has no 42) -> failed',
  tests.claim('20000000-0000-4000-8000-000000000012', '42', 'tok-f2', 'dev-b', 'ip-b'), 'failed');
select tests.assert_equals('AT-03 unknown branch id -> failed',
  tests.claim('20000000-0000-4000-8000-0000000000ff', '42', 'tok-f3', 'dev-b', 'ip-b'), 'failed');
select tests.assert_equals('AT-03 closed order (16 is cancelled) -> failed',
  tests.claim('20000000-0000-4000-8000-000000000001', '16', 'tok-f4', 'dev-b', 'ip-b'), 'failed');

select tests.logout();
update public.branches set is_active = false where id = '20000000-0000-4000-8000-000000000002';
insert into public.orders (id, restaurant_id, branch_id, ticket_number, status)
values ('30000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001', '15A', 'new'),
       ('30000000-0000-4000-8000-0000000000a2', '10000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001', '15a', 'preparing');
select tests.login_as_service_role();

select tests.assert_equals('AT-03 inactive branch (Airport has an open 42) -> failed',
  tests.claim('20000000-0000-4000-8000-000000000002', '42', 'tok-f5', 'dev-b', 'ip-b'), 'failed');
select tests.assert_equals('AT-03 two open orders with the same number (15A, 15a) -> failed',
  tests.claim('20000000-0000-4000-8000-000000000001', '15A', 'tok-f6', 'dev-b', 'ip-b'), 'failed');

-- The whole row, not only the outcome, is identical for every failure reason.
select tests.assert_equals('AT-03 the failure rows are byte-identical (outcome and retry column)',
  (select count(distinct (c.outcome, c.retry_after_seconds))::text
     from (values ('20000000-0000-4000-8000-000000000001'::uuid, '998'),
                  ('20000000-0000-4000-8000-000000000012'::uuid, '42'),
                  ('20000000-0000-4000-8000-000000000002'::uuid, '42'),
                  ('20000000-0000-4000-8000-000000000001'::uuid, '16'),
                  ('20000000-0000-4000-8000-000000000001'::uuid, '15a')) as t(branch_id, ticket),
          lateral public.claim_order(t.branch_id, t.ticket, tests.h('tok-row-' || t.ticket || t.branch_id),
                                     tests.h('dev-c'), tests.h('ip-c'), 10, 10, 300,
                                     interval '10 minutes', interval '6 hours', 5, null) c),
  '1');
select tests.assert_equals('AT-03 no failed claim created a session',
  (select count(*)::text from public.get_customer_order(tests.h('tok-f1'), interval '10 minutes')), '0');

-- ---- Rate limit per IP: the 11th attempt from one IP is refused ---------------------
select tests.assert_equals('AT-03 ten attempts from one IP (different phones) are let through',
  (select string_agg(distinct tests.claim('20000000-0000-4000-8000-000000000001', 'x' || i, 'tok-ip-' || i,
                                          'dev-ip-' || i, 'ip-limit'), ',')
     from generate_series(1, 10) as i),
  'failed');
select tests.assert_equals('AT-03 the 11th attempt from that IP is refused with Retry-After = the window',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-ip-11', 'dev-ip-11', 'ip-limit'), 'rate_limited:600');
select tests.assert_equals('AT-03 ...and the refusal is the same for an unknown number',
  tests.claim('20000000-0000-4000-8000-000000000001', 'nope', 'tok-ip-12', 'dev-ip-12', 'ip-limit'), 'rate_limited:600');
select tests.assert_equals('AT-03 a refused attempt created no session for the real number',
  tests.customer_status('tok-ip-11'), 'none');

-- ---- Rate limit per device: the 11th attempt from one device is refused -------------
select tests.assert_equals('AT-03 ten attempts from one device (different IPs) are let through',
  (select string_agg(distinct tests.claim('20000000-0000-4000-8000-000000000001', 'y' || i, 'tok-dv-' || i,
                                          'dev-limit', 'ip-dv-' || i), ',')
     from generate_series(1, 10) as i),
  'failed');
select tests.assert_equals('AT-03 the 11th attempt from that device is refused, for a real number too',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-dv-11', 'dev-limit', 'ip-dv-11'), 'rate_limited:600');

-- ---- Rate limit per branch: the 301st attempt on one branch is refused ---------------
-- Beta Mall gets 300 attempts from 300 different IPs and phones (an attacker rotating both).
select tests.assert_equals('AT-03 300 attempts on one branch from rotating IPs and phones are let through',
  (select string_agg(distinct tests.claim('20000000-0000-4000-8000-000000000011', 'z' || i, 'tok-br-' || i,
                                          'dev-br-' || i, 'ip-br-' || i), ',')
     from generate_series(1, 300) as i),
  'failed');
select tests.assert_equals('AT-03 the 301st attempt on that branch is refused even from a fresh IP and phone',
  tests.claim('20000000-0000-4000-8000-000000000011', '42', 'tok-br-301', 'dev-br-301', 'ip-br-301'), 'rate_limited:600');
select tests.assert_equals('AT-03 ...and the same for an unknown number',
  tests.claim('20000000-0000-4000-8000-000000000011', 'unknown', 'tok-br-302', 'dev-br-302', 'ip-br-302'), 'rate_limited:600');
select tests.assert_equals('AT-03 another branch is not affected by Beta Mall''s limit',
  tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-br-other', 'dev-br-other', 'ip-br-other'), 'ok');

-- ---- Pruning: attempts older than a day are deleted by the claim function ------------
select tests.logout();
insert into public.claim_attempts (key_kind, key_hash, attempted_at)
values ('ip', tests.h('ancient'), now() - interval '2 days');
select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '999', 'tok-prune', 'dev-prune', 'ip-prune');
select tests.logout();
select tests.assert_equals('AT-03 claim attempts older than a day are pruned',
  tests.count_rows($$ select 1 from public.claim_attempts where key_hash = tests.h('ancient') $$)::text, '0');
select tests.assert_equals('AT-03 claim_attempts holds hashes only: every key is 32 bytes',
  tests.count_rows($$ select 1 from public.claim_attempts where octet_length(key_hash) <> 32 $$)::text, '0');

rollback;
