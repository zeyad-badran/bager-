-- =============================================================================
-- FR-14 (customer sessions): claim, device revoke, session end and session replace each leave
-- an audit row with ids only: never the ticket number, token, hash, IP or device id. A status
-- read (last_seen_at) leaves none.
-- Serves:  FR-14, FR-08, FR-09, AT-04 · ADR-0006 "audit claims with ids only" · blueprint §14.2
-- Setup:   supabase/seed.sql Downtown 01 '42' new, 03 '7' preparing.
-- =============================================================================
begin;

select tests.login_as_service_role();
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-a', 'dev-a', 'ip-a');
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-b', 'dev-b', 'ip-b');
select tests.claim('20000000-0000-4000-8000-000000000001', '42', 'tok-c', 'dev-c', 'ip-c');

-- A removes B, C stops following, A moves to order 7 (replaced).
select public.revoke_customer_device(tests.h('tok-a'),
  (select session_id from public.list_customer_devices(tests.h('tok-b'), interval '10 minutes') where is_this_device),
  interval '10 minutes');
select public.end_customer_session(tests.h('tok-c'));
select tests.claim('20000000-0000-4000-8000-000000000001', '7', 'tok-a2', 'dev-a', 'ip-a', 'tok-a');
-- A few status reads (they may update last_seen_at).
select tests.customer_status('tok-a2');
select tests.customer_status('tok-a2');

select tests.logout();
create temporary table sessions_by_token on commit drop as
  select token_hash, id from public.customer_sessions;

-- Counted for THIS test's sessions only: audit_logs is append-only, so committed fixtures of other tests
-- (the slice 06 concurrency test claims and subscribes real sessions) leave INSERT rows behind.
select tests.assert_equals('FR-14 each claim wrote one INSERT audit row for its session (4 claims)',
  tests.count_rows($$ select 1 from public.audit_logs where entity_table = 'customer_sessions' and action = 'INSERT'
                        and entity_id in (select id from sessions_by_token) $$)::text,
  '4');
select tests.assert_equals('FR-14 the claim rows carry the tenant, branch and session id, and no actor',
  (select count(*)::text from public.audit_logs l
     join public.customer_sessions s on s.id = l.entity_id
    where l.entity_table = 'customer_sessions' and l.action = 'INSERT'
      and l.restaurant_id = s.restaurant_id and l.branch_id = s.branch_id and l.actor_user_id is null),
  '4');
select tests.assert_equals('FR-14 device revoke: event device_revoked on B, by A',
  (select (details ->> 'event') || ' by ' || ((details ->> 'by_session_id')::uuid
             = (select id from sessions_by_token where token_hash = tests.h('tok-a')))::text
     from public.audit_logs
    where entity_table = 'customer_sessions'
      and entity_id = (select id from sessions_by_token where token_hash = tests.h('tok-b'))
      and action = 'UPDATE'),
  'device_revoked by true');
select tests.assert_equals('FR-14 session end: event session_ended on C',
  (select details ->> 'event' from public.audit_logs
    where entity_table = 'customer_sessions' and action = 'UPDATE'
      and entity_id = (select id from sessions_by_token where token_hash = tests.h('tok-c'))),
  'session_ended');
select tests.assert_equals('FR-14 replace: event session_replaced on A''s old session, by the new one',
  (select (details ->> 'event') || ' by ' || ((details ->> 'by_session_id')::uuid
             = (select id from sessions_by_token where token_hash = tests.h('tok-a2')))::text
     from public.audit_logs
    where entity_table = 'customer_sessions' and action = 'UPDATE'
      and entity_id = (select id from sessions_by_token where token_hash = tests.h('tok-a'))),
  'session_replaced by true');
select tests.assert_equals('FR-14 status reads wrote no audit rows (exactly 3 UPDATE rows in total)',
  tests.count_rows($$ select 1 from public.audit_logs where entity_table = 'customer_sessions' and action = 'UPDATE' $$)::text,
  '3');

-- Privacy: nothing readable or hashed reaches the audit log.
select tests.assert_equals('FR-14 no customer-session audit row contains a ticket number, token, hash, IP or device id',
  (select count(*)::text from public.audit_logs l
    where l.entity_table = 'customer_sessions'
      and (l.details::text ~ '"(ticket_number|token|token_hash|ip|device|key_hash)"'
           or l.details::text like '%tok-%'
           or exists (select 1 from public.customer_sessions s
                       where l.details::text like '%' || encode(s.token_hash, 'hex') || '%')
           or exists (select 1 from public.claim_attempts a
                       where l.details::text like '%' || encode(a.key_hash, 'hex') || '%'))),
  '0');
select tests.assert_equals('FR-14 the audit details hold only the keys event and by_session_id',
  (select string_agg(distinct k, ',' order by k) from public.audit_logs l, jsonb_object_keys(l.details) k
    where l.entity_table = 'customer_sessions'),
  'by_session_id,event');

rollback;
