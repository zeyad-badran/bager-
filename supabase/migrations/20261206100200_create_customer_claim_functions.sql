-- =============================================================================
-- Purpose:      The customer access API: six SECURITY DEFINER functions the server calls
--               with the service role (and nothing else can call): branch identity, claim,
--               status read, device list, device revoke, end own session.
-- Serves:       FR-07 (branch entry), FR-08 (claim), FR-09 (devices, revocation), FR-13
--               (status page), FR-14 (audit), AT-03, AT-04, AT-08 (open-page half), AT-11
--               · blueprint §5.2, §9, §14 · ADR-0006, ADR-0007 (Accepted), slice 03
-- Depends on:   20261206100000 (customer_sessions), 20261206100100 (claim_attempts),
--               20261123100000 (orders), 20261120100100 (restaurants, branches),
--               20261120100400 (audit_logs)
-- Not included: push subscriptions and sending (ADR-0004 Open); staff revocation (reserved
--               reason 'staff'); per-branch customer settings (docs/future-plan.md §4).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- CALLING CONVENTION (apps/web/src/modules/claims/supabase-claims-repository.ts):
--   * Every hash argument is 32 bytes computed by the server: HMAC-SHA256 under CLAIM_SERVER_KEY.
--     No raw token, IP address or device id ever reaches the database.
--   * Limits, TTL, device cap and grace period are PARAMETERS, passed from one typed settings
--     object (apps/web/src/modules/claims/settings.ts), so no product number is hard-coded here.
--   * SECURITY: execute is granted to service_role only. Route handlers never read or write the
--     tables directly; service_role has no table privilege on them either (see 20261206100000/100).
--
-- NO ENUMERATION (ADR-0006, AT-03): claim_order() answers 'failed' for unknown number, wrong
-- branch, inactive branch, closed order and "more than one open order has this number". The rate
-- limit is checked BEFORE the order lookup, so a refusal never depends on whether a number exists.
-- 'device_cap' is answered only after a unique match (deliberate trade-off: the real customer is
-- told "too many phones"). The server pads every claim answer to a minimum response time.

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable through the API)
-- ---------------------------------------------------------------------------

-- The caller's session, if it is still live: not revoked, not expired, and its order is open or
-- closed less than the grace period ago (the customer sees "Collected"/"Cancelled" once).
create function private.live_customer_session(p_token_hash bytea, p_grace_after_close interval)
returns setof public.customer_sessions
language sql
stable
security definer
set search_path = ''
as $$
  select s.*
    from public.customer_sessions s
    join public.orders o on o.id = s.order_id
   where s.token_hash = p_token_hash
     and s.revoked_at is null
     and s.expires_at > now()
     and (o.closed_at is null or o.closed_at > now() - p_grace_after_close);
$$;

comment on function private.live_customer_session(bytea, interval) is
  'The live session for a token hash (not revoked, not expired, order open or closed within the grace period); empty otherwise.';

-- FR-14: revocations are audited here, explicitly, because the generic trigger records only
-- column names and could not tell the events apart. Ids and an event name only (blueprint §14.2):
-- never the ticket number, token, hash, IP or device id.
create function private.audit_customer_session_event(
  p_session        public.customer_sessions,
  p_event          text,
  p_by_session_id  uuid
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_logs
    (restaurant_id, branch_id, actor_user_id, action, entity_table, entity_id, details)
  values
    (p_session.restaurant_id, p_session.branch_id, null, 'UPDATE', 'customer_sessions', p_session.id,
     jsonb_build_object('event', p_event)
       || case when p_by_session_id is null then '{}'::jsonb
               else jsonb_build_object('by_session_id', p_by_session_id) end);
$$;

comment on function private.audit_customer_session_event(public.customer_sessions, text, uuid) is
  'Writes one audit row for a session revocation: event device_revoked, session_ended or session_replaced, plus the acting session id.';

revoke all on function private.live_customer_session(bytea, interval) from public, anon, authenticated, service_role;
revoke all on function private.audit_customer_session_event(public.customer_sessions, text, uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- get_branch_identity: what the branch entry page shows (FR-07).
-- SECURITY: an unknown id and an inactive branch give the same empty answer.
-- ---------------------------------------------------------------------------
create function public.get_branch_identity(p_branch_id uuid)
returns table (restaurant_name text, branch_name text, time_zone text, locale text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.name, coalesce(b.display_name, b.name), b.time_zone, b.locale
    from public.branches b
    join public.restaurants r on r.id = b.restaurant_id
   where b.id = p_branch_id
     and b.is_active;
$$;

comment on function public.get_branch_identity(uuid) is
  'FR-07: restaurant name, branch display name, time zone and locale of an ACTIVE branch; empty for unknown or inactive.';

-- ---------------------------------------------------------------------------
-- claim_order: branch + ticket number -> a new session for the one open order (FR-08, ADR-0006).
-- Returns exactly one row (outcome, retry_after_seconds):
--   ok            session created (p_token_hash now resolves)
--   failed        generic failure, identical for every "no unique open order" reason
--   rate_limited  retry_after_seconds says when the blocking key frees up
--   device_cap    the order already has p_device_cap live sessions
-- ---------------------------------------------------------------------------
create function public.claim_order(
  p_branch_id            uuid,
  p_ticket_number        text,
  p_token_hash           bytea,
  p_device_hash          bytea,
  p_ip_hash              bytea,
  p_ip_limit             integer,
  p_device_limit         integer,
  p_branch_limit         integer,
  p_rate_window          interval,
  p_session_ttl          interval,
  p_device_cap           integer,
  p_previous_token_hash  bytea default null
)
returns table (outcome text, retry_after_seconds integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- Attempts are kept a day (well past any window) and then deleted (blueprint §14.2).
  c_attempt_retention constant interval := interval '1 day';
  v_branch_key     bytea;
  v_retry_after    integer;
  v_matches        integer;
  v_order_id       uuid;
  v_restaurant_id  uuid;
  v_previous       public.customer_sessions;
  v_live_sessions  integer;
  v_session_id     uuid;
begin
  if p_branch_id is null or p_ticket_number is null or p_token_hash is null
     or p_device_hash is null or p_ip_hash is null
     or coalesce(p_ip_limit, 0) < 1 or coalesce(p_device_limit, 0) < 1 or coalesce(p_branch_limit, 0) < 1
     or coalesce(p_device_cap, 0) < 1
     or p_rate_window is null or p_rate_window <= interval '0'
     or p_session_ttl is null or p_session_ttl <= interval '0' then
    raise exception 'invalid claim arguments' using errcode = '22023';
  end if;

  -- The branch key is a hash too, so claim_attempts holds no readable value at all.
  v_branch_key := pg_catalog.sha256(pg_catalog.convert_to('branch:' || p_branch_id::text, 'UTF8'));

  -- CONCURRENCY: claims of one branch run one at a time (a claim is a few index lookups), so
  -- the rate-limit counts, the device cap and the "replace my old session" step cannot be
  -- raced by parallel requests. Different branches do not wait for each other.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('claim_order:' || p_branch_id::text, 0));

  delete from public.claim_attempts a where a.attempted_at < now() - c_attempt_retention;

  -- 1. Rate limits FIRST (sliding window per key). A blocked attempt is counted against no key,
  --    so one noisy phone on shared Wi-Fi cannot keep the IP blocked (spike design).
  with keys (key_kind, key_hash, max_attempts) as (
    values ('ip',     p_ip_hash,     p_ip_limit),
           ('device', p_device_hash, p_device_limit),
           ('branch', v_branch_key,  p_branch_limit)
  ),
  used as (
    select k.key_kind, k.max_attempts, count(a.id) as attempts, min(a.attempted_at) as oldest
      from keys k
      left join public.claim_attempts a
        on a.key_kind = k.key_kind
       and a.key_hash = k.key_hash
       and a.attempted_at > now() - p_rate_window
     group by k.key_kind, k.max_attempts
  )
  select max(greatest(1, ceil(extract(epoch from (u.oldest + p_rate_window - now())))))::integer
    into v_retry_after
    from used u
   where u.attempts >= u.max_attempts;

  if v_retry_after is not null then
    return query select 'rate_limited'::text, v_retry_after;
    return;
  end if;

  insert into public.claim_attempts (key_kind, key_hash)
  values ('ip', p_ip_hash), ('device', p_device_hash), ('branch', v_branch_key);

  -- 2. Exactly one OPEN order with this number in this ACTIVE branch (case-insensitive, trimmed).
  --    Everything else is the same 'failed' (ADR-0006: no enumeration).
  select count(*)::integer, (array_agg(o.id))[1], (array_agg(o.restaurant_id))[1]
    into v_matches, v_order_id, v_restaurant_id
    from public.orders o
    join public.branches b on b.id = o.branch_id
   where o.branch_id = p_branch_id
     and b.is_active
     and o.status in ('new', 'preparing', 'ready')
     and upper(btrim(o.ticket_number)) = upper(btrim(p_ticket_number));

  if v_matches <> 1 then
    return query select 'failed'::text, null::integer;
    return;
  end if;

  -- 3. The browser's current live session (any order), which this claim replaces: one browser
  --    follows one order and does not hold a device slot twice.
  if p_previous_token_hash is not null then
    select s.* into v_previous
      from public.customer_sessions s
     where s.token_hash = p_previous_token_hash
       and s.revoked_at is null
       and s.expires_at > now();
  end if;

  -- 4. Device cap (a setting, blueprint §3.2), not counting the session being replaced.
  select count(*)::integer into v_live_sessions
    from public.customer_sessions s
   where s.order_id = v_order_id
     and s.revoked_at is null
     and s.expires_at > now()
     and s.id is distinct from v_previous.id;

  if v_live_sessions >= p_device_cap then
    return query select 'device_cap'::text, null::integer;
    return;
  end if;

  -- 5. The session, bound to the order INSTANCE. The audit trigger records the claim (ids only).
  insert into public.customer_sessions (restaurant_id, branch_id, order_id, token_hash, expires_at)
  values (v_restaurant_id, p_branch_id, v_order_id, p_token_hash, now() + p_session_ttl)
  returning id into v_session_id;

  if v_previous.id is not null then
    update public.customer_sessions s
       set revoked_at = now(), revoked_reason = 'replaced'
     where s.id = v_previous.id;
    perform private.audit_customer_session_event(v_previous, 'session_replaced', v_session_id);
  end if;

  return query select 'ok'::text, null::integer;
end;
$$;

comment on function public.claim_order(uuid, text, bytea, bytea, bytea, integer, integer, integer, interval, interval, integer, bytea) is
  'FR-08/ADR-0006: rate limits, then the one open order with this ticket number in an active branch, then the device cap, then a new session. One row: ok | failed | rate_limited | device_cap.';

-- ---------------------------------------------------------------------------
-- get_customer_order: the status page read (FR-13, ADR-0007 polling).
-- Empty (same as an unknown token) when the session is revoked, expired, or its order closed
-- longer than the grace period ago.
-- ---------------------------------------------------------------------------
create function public.get_customer_order(p_token_hash bytea, p_grace_after_close interval)
returns table (
  status              public.order_status,
  version             integer,
  ticket_number       text,
  restaurant_name     text,
  branch_name         text,
  time_zone           text,
  locale              text,
  ready_at            timestamptz,
  ended               boolean,
  session_expires_at  timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- Write throttle, not a product setting: a phone polling every few seconds must not write a
  -- row every few seconds. "Last seen" to the minute is enough for later cleanup jobs.
  c_last_seen_every constant interval := interval '1 minute';
  v_session public.customer_sessions;
begin
  select * into v_session from private.live_customer_session(p_token_hash, p_grace_after_close);
  if not found then
    return;
  end if;

  update public.customer_sessions s
     set last_seen_at = now()
   where s.id = v_session.id
     and s.last_seen_at < now() - c_last_seen_every;

  -- Only the caller's own order (ADR-0006: no listing, no other customers' numbers).
  return query
  select o.status, o.version, o.ticket_number, r.name, coalesce(b.display_name, b.name),
         b.time_zone, b.locale, o.ready_at, o.status in ('collected', 'cancelled'), v_session.expires_at
    from public.orders o
    join public.branches b on b.id = o.branch_id
    join public.restaurants r on r.id = o.restaurant_id
   where o.id = v_session.order_id;
end;
$$;

comment on function public.get_customer_order(bytea, interval) is
  'FR-13: status of the caller''s own order (status, version, ticket, names, time zone, locale, ready_at, ended, session expiry); empty when the session no longer resolves.';

-- ---------------------------------------------------------------------------
-- list_customer_devices: the live sessions of the caller's own order (FR-09, AT-04).
-- Opaque session ids, creation time and "this phone"; nothing about the order or other orders.
-- ---------------------------------------------------------------------------
create function public.list_customer_devices(p_token_hash bytea, p_grace_after_close interval)
returns table (session_id uuid, created_at timestamptz, is_this_device boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select l.id, l.order_id from private.live_customer_session(p_token_hash, p_grace_after_close) l
  )
  select s.id, s.created_at, s.id = me.id
    from public.customer_sessions s
    join me on s.order_id = me.order_id
   where s.revoked_at is null
     and s.expires_at > now()
   order by s.created_at, s.id;
$$;

comment on function public.list_customer_devices(bytea, interval) is
  'FR-09: live sessions of the caller''s own order (id, created_at, is_this_device); empty when the caller''s session no longer resolves.';

-- ---------------------------------------------------------------------------
-- revoke_customer_device: remove ANOTHER phone of the same order (FR-09, AT-04).
-- false, identically, for: itself, another order's session, an unknown id, an already revoked
-- session, or a caller whose own session no longer resolves.
-- ---------------------------------------------------------------------------
create function public.revoke_customer_device(
  p_token_hash         bytea,
  p_target_session_id  uuid,
  p_grace_after_close  interval
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me      public.customer_sessions;
  v_target  public.customer_sessions;
begin
  select * into v_me from private.live_customer_session(p_token_hash, p_grace_after_close);
  if not found or p_target_session_id is null or p_target_session_id = v_me.id then
    return false;
  end if;

  -- CONCURRENCY: lock both rows in id order, so two phones removing each other at the same
  -- moment wait instead of deadlocking; then re-check that the caller is still live, so at most
  -- one of the two removals wins.
  perform 1
     from public.customer_sessions s
    where s.id in (v_me.id, p_target_session_id)
    order by s.id
      for update;

  if not exists (select 1 from public.customer_sessions s
                  where s.id = v_me.id and s.revoked_at is null) then
    return false;
  end if;

  update public.customer_sessions s
     set revoked_at = now(), revoked_reason = 'customer'
   where s.id = p_target_session_id
     and s.order_id = v_me.order_id
     and s.revoked_at is null
     and s.expires_at > now()
  returning s.* into v_target;

  if not found then
    return false;
  end if;

  perform private.audit_customer_session_event(v_target, 'device_revoked', v_me.id);
  return true;
end;
$$;

comment on function public.revoke_customer_device(bytea, uuid, interval) is
  'FR-09/AT-04: revokes another live session of the caller''s own order. Same false for self, other order, unknown or already revoked.';

-- ---------------------------------------------------------------------------
-- end_customer_session: "Stop following on this phone" (FR-09). IDEMPOTENT: a second call,
-- or a call with an unknown token, just returns false.
-- ---------------------------------------------------------------------------
create function public.end_customer_session(p_token_hash bytea)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.customer_sessions;
begin
  update public.customer_sessions s
     set revoked_at = now(), revoked_reason = 'customer'
   where s.token_hash = p_token_hash
     and s.revoked_at is null
     and s.expires_at > now()
  returning s.* into v_session;

  if not found then
    return false;
  end if;

  perform private.audit_customer_session_event(v_session, 'session_ended', v_session.id);
  return true;
end;
$$;

comment on function public.end_customer_session(bytea) is
  'FR-09: revokes the caller''s own live session (reason customer). Returns false when there is none.';

-- ---------------------------------------------------------------------------
-- Grants. Supabase grants new functions to the API roles by default: revoke first, then allow
-- the server's service role only. anon and authenticated (browsers, staff) cannot call these.
-- ---------------------------------------------------------------------------
revoke all on function public.get_branch_identity(uuid) from public, anon, authenticated;
revoke all on function public.claim_order(uuid, text, bytea, bytea, bytea, integer, integer, integer, interval, interval, integer, bytea)
  from public, anon, authenticated;
revoke all on function public.get_customer_order(bytea, interval) from public, anon, authenticated;
revoke all on function public.list_customer_devices(bytea, interval) from public, anon, authenticated;
revoke all on function public.revoke_customer_device(bytea, uuid, interval) from public, anon, authenticated;
revoke all on function public.end_customer_session(bytea) from public, anon, authenticated;

grant execute on function public.get_branch_identity(uuid) to service_role;
grant execute on function public.claim_order(uuid, text, bytea, bytea, bytea, integer, integer, integer, interval, interval, integer, bytea)
  to service_role;
grant execute on function public.get_customer_order(bytea, interval) to service_role;
grant execute on function public.list_customer_devices(bytea, interval) to service_role;
grant execute on function public.revoke_customer_device(bytea, uuid, interval) to service_role;
grant execute on function public.end_customer_session(bytea) to service_role;
