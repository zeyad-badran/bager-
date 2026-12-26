-- =============================================================================
-- Tiny test toolkit for the SQL tests in supabase/tests/. Loaded by
-- scripts/test-db.sh before the tests run. Lives in its own `tests` schema so
-- it never mixes with application objects, and is never part of a migration.
--
-- Every helper runs with the privileges of the CURRENT role. After
-- tests.login_as(...) that is `authenticated`, so row level security applies
-- exactly as it would for a real signed-in user.
-- =============================================================================

create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

-- Act as a signed-in user. The id goes into the same JWT claim that auth.uid()
-- reads in production. `set local` ends with the surrounding transaction.
create or replace function tests.login_as(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user_id, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';
end;
$$;

-- Act as a visitor who is not signed in.
create or replace function tests.login_as_anon()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role anon';
end;
$$;

-- Back to the database owner (the role that ran the migrations).
create or replace function tests.logout()
returns void
language plpgsql
as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end;
$$;

-- How many rows would this query return for the current role?
create or replace function tests.count_rows(p_sql text)
returns bigint
language plpgsql
as $$
declare
  v_count bigint;
begin
  execute 'select count(*) from (' || p_sql || ') as q' into v_count;
  return v_count;
end;
$$;

-- How many rows did this INSERT/UPDATE/DELETE actually change for the current role?
-- RLS filters rows silently on UPDATE/DELETE, so "0 rows" is how a block shows up.
create or replace function tests.rows_affected(p_sql text)
returns bigint
language plpgsql
as $$
declare
  v_count bigint;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Compare two values as text; stop the test run on a mismatch.
create or replace function tests.assert_equals(p_label text, p_actual text, p_expected text)
returns void
language plpgsql
as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'PASS: %', p_label;
end;
$$;

-- The statement must fail with exactly this SQLSTATE
-- (42501 = insufficient privilege / RLS violation, 23514 = check violation, ...).
create or replace function tests.assert_raises(p_label text, p_sql text, p_sqlstate text)
returns void
language plpgsql
as $$
begin
  execute p_sql;
  raise exception 'FAIL: % (expected error %, but the statement succeeded)', p_label, p_sqlstate
    using errcode = 'P0001';
exception
  when others then
    if sqlstate = p_sqlstate then
      raise notice 'PASS: %', p_label;
    elsif sqlstate = 'P0001' and sqlerrm like 'FAIL: %' then
      raise;  -- our own "it succeeded" failure above
    else
      raise exception 'FAIL: % (expected error %, got % - %)', p_label, p_sqlstate, sqlstate, sqlerrm;
    end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Customer claim helpers (slice 03). The customer functions are callable by service_role
-- only (the server), so the tests act as that role, exactly like the server does.
-- ---------------------------------------------------------------------------

-- Act as the server's service role (no user: auth.uid() is NULL).
create or replace function tests.login_as_service_role()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '', true);
  execute 'set local role service_role';
end;
$$;

-- A stand-in for the server's HMAC: 32 bytes derived from a readable test label.
create or replace function tests.h(p_label text)
returns bytea
language sql
immutable
as $$ select sha256(convert_to(p_label, 'UTF8')) $$;

-- public.claim_order() with the slice 03 default settings (apps/web/src/modules/claims/settings.ts):
-- 10 per IP, 10 per device, 300 per branch per 10 minutes; 6 h sessions; 5 phones per order.
-- Returns 'ok', 'failed', 'device_cap' or 'rate_limited:<seconds>' so a test can compare one string.
create or replace function tests.claim(
  p_branch_id   uuid,
  p_ticket      text,
  p_token       text,
  p_device      text default 'device-1',
  p_ip          text default 'ip-1',
  p_previous    text default null,
  p_device_cap  integer default 5
)
returns text
language sql
as $$
  select c.outcome || coalesce(':' || c.retry_after_seconds, '')
    from public.claim_order(p_branch_id, p_ticket, tests.h(p_token), tests.h(p_device), tests.h(p_ip),
                            10, 10, 300, interval '10 minutes', interval '6 hours', p_device_cap,
                            case when p_previous is null then null else tests.h(p_previous) end) c
$$;

-- Status of the order a token follows, as 'status/version/ended', or 'none' when it no longer resolves.
create or replace function tests.customer_status(p_token text, p_grace interval default interval '10 minutes')
returns text
language sql
as $$
  select coalesce((select o.status::text || '/' || o.version || '/' || o.ended
                     from public.get_customer_order(tests.h(p_token), p_grace) o), 'none')
$$;

-- ---------------------------------------------------------------------------
-- Notification helpers (slice 06a). The numbers mirror supabase/functions/_shared/settings.ts:
-- batch 20, lease 60 s, 6 attempts, push TTL 600 s, and the push-service host allowlist.
-- ---------------------------------------------------------------------------

-- The allowlist the server passes to save_push_subscription().
create or replace function tests.push_hosts()
returns text[]
language sql
immutable
as $$ select array['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', '*.notify.windows.com'] $$;

-- A well-formed (fake) browser public key: base64url of a 65-byte uncompressed point starts with 'B', 87 chars.
-- (encode(..., 'base64') wraps lines every 76 characters; translate() drops the newline.)
create or replace function tests.p256dh(p_seed text)
returns text
language sql
immutable
as $$ select 'B' || left(translate(encode(sha512(convert_to(p_seed, 'UTF8')), 'base64'), E'+/=\n', '-_A'), 86) $$;

-- A well-formed (fake) auth secret: base64url of 16 bytes, 22 chars.
create or replace function tests.auth_secret(p_seed text)
returns text
language sql
immutable
as $$ select left(translate(encode(sha256(convert_to(p_seed, 'UTF8')), 'base64'), '+/=', '-_A'), 22) $$;

-- Subscribe the phone holding p_token, as the customer route would. Returns the function's boolean.
create or replace function tests.subscribe(p_token text, p_endpoint text default null, p_locale text default 'en')
returns boolean
language sql
as $$
  select public.save_push_subscription(
    tests.h(p_token),
    coalesce(p_endpoint, 'https://fcm.googleapis.com/fcm/send/' || p_token),
    tests.p256dh(p_token), tests.auth_secret(p_token), p_locale, tests.push_hosts())
$$;

-- The subscription row of the phone holding p_token (any state), for assertions.
create or replace function tests.subscription_of(p_token text)
returns public.push_subscriptions
language sql
as $$
  select p.* from public.push_subscriptions p
    join public.customer_sessions s on s.id = p.session_id
   where s.token_hash = tests.h(p_token)
$$;

-- One worker batch with the default settings.
create or replace function tests.claim_batch(p_limit integer default 20)
returns table (delivery_id uuid, attempts integer, endpoint text)
language sql
as $$
  select b.delivery_id, b.attempts, b.endpoint
    from public.claim_notification_batch(p_limit, 60, 6, 600) b
$$;

-- ---------------------------------------------------------------------------
-- Onboarding helper (slice 07a)
-- ---------------------------------------------------------------------------

-- The error a statement raises, as 'SQLSTATE message', or 'no error'. Used to prove that
-- different refusals are IDENTICAL, not merely that each one fails (AT-11).
create or replace function tests.error_of(p_sql text)
returns text
language plpgsql
as $$
begin
  execute p_sql;
  return 'no error';
exception
  when others then
    return sqlstate || ' ' || sqlerrm;
end;
$$;
