-- =============================================================================
-- Purpose:      The customer push API, called by the server's customer routes with the session token's HMAC
--               (same pattern as claim_order): save (subscribe or replace), remove (turn off), and read
--               whether this phone is subscribed.
-- Serves:       FR-12, FR-09 (push is per phone), AT-08 (saying no changes nothing else), AT-11, FR-14
--               · ADR-0006 (sessions per phone), ADR-0004 · slice 06a items 1.4 and 3
-- Depends on:   20261210100000 (push_subscriptions, allowlist helper), 20261210100300
--               (private.disable_push_subscription), 20261206100000 (customer_sessions)
-- Not included: disabling on session revoke (20261210100500).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- SECURITY:
--   * The caller is identified ONLY by the 32-byte HMAC of its session token (computed by the server under
--     CLAIM_SERVER_KEY). Every refusal (no session, ended or expired session, closed order, endpoint off the
--     allowlist) is the same false, so the answer reveals nothing (ADR-0006).
--   * The allowlist is a parameter (PUSH host allowlist setting, apps/web/src/modules/claims/settings.ts) checked
--     here, and the table check of 20261210100000 enforces the fixed list again whoever writes.
--   * execute is granted to service_role only.

-- The caller's session if it is live (not revoked, not expired) and its order is still OPEN. Push is about
-- READY, so a closed order (even within the page's grace period) takes no new subscription.
create function private.open_order_session(p_token_hash bytea)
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
     and o.closed_at is null;
$$;

comment on function private.open_order_session(bytea) is
  'The live session for a token hash whose order is still open; empty otherwise.';

revoke all on function private.open_order_session(bytea) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- save_push_subscription: subscribe this phone, or replace its subscription (new endpoint, keys or locale).
-- ---------------------------------------------------------------------------
create function public.save_push_subscription(
  p_token_hash     bytea,
  p_endpoint       text,
  p_p256dh         text,
  p_auth           text,
  p_locale         text,
  p_allowed_hosts  text[]
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session   public.customer_sessions;
  v_id        uuid;
  v_inserted  boolean;
begin
  if p_token_hash is null or p_endpoint is null or p_p256dh is null or p_auth is null or p_locale is null
     or not private.is_push_endpoint_allowed(p_endpoint, p_allowed_hosts)
     or pg_catalog.length(p_endpoint) > 2048
     or p_p256dh !~ '^B[A-Za-z0-9_-]{86}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$'
     or p_locale not in ('en', 'ar') then
    return false;
  end if;

  select * into v_session from private.open_order_session(p_token_hash);
  if not found then
    return false;
  end if;

  -- One row per session: a phone that subscribes again replaces its row and is live again.
  -- (xmax = 0) is true for a fresh insert and false when the existing row was updated.
  insert into public.push_subscriptions
    (restaurant_id, branch_id, order_id, session_id, endpoint, p256dh, auth, locale)
  values
    (v_session.restaurant_id, v_session.branch_id, v_session.order_id, v_session.id, p_endpoint, p_p256dh, p_auth, p_locale)
  on conflict (session_id) do update
    set endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, locale = excluded.locale,
        disabled_at = null, disabled_reason = null
  returning id, (xmax = 0) into v_id, v_inserted;

  -- FR-14: the insert is audited by the generic trigger; a replacement is audited here (ids and event only).
  if not v_inserted then
    insert into public.audit_logs (restaurant_id, branch_id, actor_user_id, action, entity_table, entity_id, details)
    values (v_session.restaurant_id, v_session.branch_id, null, 'UPDATE', 'push_subscriptions', v_id,
            jsonb_build_object('event', 'push_subscription_replaced'));
  end if;
  return true;
end;
$$;

comment on function public.save_push_subscription(bytea, text, text, text, text, text[]) is
  'FR-12: saves (or replaces) the push subscription of the caller''s live session for its open order. Same false for every refusal (no session, ended, closed order, endpoint off the allowlist, malformed keys).';

-- ---------------------------------------------------------------------------
-- remove_push_subscription: "turn notifications off" on this phone. IDEMPOTENT: always true for a caller
-- whose session exists (even with nothing to disable), false only for an unknown token.
-- ---------------------------------------------------------------------------
create function public.remove_push_subscription(p_token_hash bytea)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session_id uuid;
  v_subscription_id uuid;
begin
  select s.id into v_session_id from public.customer_sessions s where s.token_hash = p_token_hash;
  if not found then
    return false;
  end if;

  select p.id into v_subscription_id from public.push_subscriptions p where p.session_id = v_session_id;
  if found then
    perform private.disable_push_subscription(v_subscription_id, 'customer');
  end if;
  return true;
end;
$$;

comment on function public.remove_push_subscription(bytea) is
  'FR-12/AT-08: disables the caller''s push subscription (reason customer). Idempotent; false only for an unknown token.';

-- ---------------------------------------------------------------------------
-- has_push_subscription: is this phone currently subscribed? (the status page shows "on" or "off").
-- ---------------------------------------------------------------------------
create function public.has_push_subscription(p_token_hash bytea)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.customer_sessions s
      join public.push_subscriptions p on p.session_id = s.id
     where s.token_hash = p_token_hash
       and s.revoked_at is null
       and s.expires_at > now()
       and p.disabled_at is null);
$$;

comment on function public.has_push_subscription(bytea) is
  'FR-12: true when the caller''s live session has a live push subscription.';

revoke all on function public.save_push_subscription(bytea, text, text, text, text, text[]) from public, anon, authenticated;
revoke all on function public.remove_push_subscription(bytea) from public, anon, authenticated;
revoke all on function public.has_push_subscription(bytea) from public, anon, authenticated;

grant execute on function public.save_push_subscription(bytea, text, text, text, text, text[]) to service_role;
grant execute on function public.remove_push_subscription(bytea) to service_role;
grant execute on function public.has_push_subscription(bytea) to service_role;
