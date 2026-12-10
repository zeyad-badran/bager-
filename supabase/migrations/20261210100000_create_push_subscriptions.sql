-- =============================================================================
-- Purpose:      Create `push_subscriptions`: one browser push subscription per phone (per customer
--               session), plus the two immutable helpers that check a push endpoint against the
--               push-service host allowlist (used by the table check and by save_push_subscription()).
-- Serves:       FR-12 (READY notification), FR-09 (push is per phone), AT-11 (tenant isolation of
--               subscriptions), FR-14 (audit, ids only) · blueprint §7.4, §14.2 · ADR-0004 (Accepted)
--               · slice 06a item 1.1
-- Depends on:   20261206100000 (customer_sessions), 20261123100000 (orders), 20261120100400
--               (private.audit_row_change)
-- Not included: deliveries (20261210100200), the functions that save, remove and disable subscriptions
--               (20261210100300, 20261210100400, 20261210100500).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- DESIGN:
--   * Composite FKs to the order AND to the customer session (id, order_id, restaurant_id, branch_id), so a
--     subscription can never point at another tenant's, branch's or order's data, nor pair a session with an
--     order it does not follow (AT-11), even if the code that writes it has a bug.
--   * unique (session_id): at most one subscription per phone; a phone that subscribes again replaces its row.
--   * SECURITY (SSRF): the endpoint is where the dispatcher sends an HTTP request, so the table itself accepts
--     only https URLs on the push-service allowlist (exact host, or ONE label under a "*." entry), with no port,
--     credentials or IP literal. The list here is a safety net and must match PUSH_SETTINGS.allowedPushHosts in
--     supabase/functions/_shared/settings.ts (a unit test compares them); changing it needs a new migration.
--   * Customers and staff never read endpoints or keys: RLS on, no policy, no table privilege for any API role.
--     Only the SECURITY DEFINER functions of the following migrations touch this table.

-- The session FK below needs a unique key over these four columns. id alone is already unique, so this
-- adds no rule to customer_sessions; it only lets other tables reference a session together with its order
-- and tenant.
alter table public.customer_sessions
  add constraint customer_sessions_id_order_tenant_unique unique (id, order_id, restaurant_id, branch_id);

-- ---------------------------------------------------------------------------
-- Endpoint allowlist helpers (pure, immutable)
-- ---------------------------------------------------------------------------

-- The host of an https URL with no port, no credentials and no IP-literal brackets; NULL otherwise.
-- Only lower-case letters, digits, hyphens and dots are accepted (browsers hand out lower-case hosts).
create function private.push_endpoint_host(p_endpoint text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select (pg_catalog.regexp_match(p_endpoint, '^https://([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:/[^\s]*)?$'))[1];
$$;

comment on function private.push_endpoint_host(text) is
  'Host of an https push endpoint (lower case, no port, no credentials, no IP brackets), or NULL when the URL has any other shape.';

-- true when the endpoint's host is an exact entry of p_allowed_hosts, or exactly ONE label under a "*.<suffix>"
-- entry (wns2-par02p.notify.windows.com matches *.notify.windows.com; a.b.notify.windows.com and
-- notify.windows.com do not). An all-numeric host (an IPv4 literal) never matches.
create function private.is_push_endpoint_allowed(p_endpoint text, p_allowed_hosts text[])
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  with host as (select private.push_endpoint_host(p_endpoint) as name)
  select coalesce(
           (select host.name !~ '^[0-9.]+$'
                   and exists (
                     select 1
                       from pg_catalog.unnest(p_allowed_hosts) as allowed (entry)
                      where (pg_catalog.left(allowed.entry, 2) <> '*.' and host.name = allowed.entry)
                         or (pg_catalog.left(allowed.entry, 2) = '*.'
                             and pg_catalog.length(host.name) > pg_catalog.length(allowed.entry) - 1
                             and pg_catalog.right(host.name, pg_catalog.length(allowed.entry) - 1) = pg_catalog.substr(allowed.entry, 2)
                             and pg_catalog.strpos(pg_catalog.left(host.name, pg_catalog.length(host.name) - pg_catalog.length(allowed.entry) + 1), '.') = 0))
              from host
             where host.name is not null),
           false);
$$;

comment on function private.is_push_endpoint_allowed(text, text[]) is
  'SSRF guard: true only for an https endpoint whose host is on the allowlist (exact, or one label under a *. entry).';

revoke all on function private.push_endpoint_host(text) from public, anon, authenticated, service_role;
revoke all on function private.is_push_endpoint_allowed(text, text[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- push_subscriptions
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  id                uuid        not null default gen_random_uuid(),
  restaurant_id     uuid        not null,
  branch_id         uuid        not null,
  order_id          uuid        not null,
  session_id        uuid        not null,
  endpoint          text        not null,
  p256dh            text        not null,
  auth              text        not null,
  locale            text        not null,
  created_at        timestamptz not null default now(),
  disabled_at       timestamptz,
  disabled_reason   text,
  last_accepted_at  timestamptz,

  constraint push_subscriptions_pkey primary key (id),
  -- One subscription per phone (per customer session).
  constraint push_subscriptions_session_unique unique (session_id),
  -- Lets deliveries reference a subscription together with its order and tenant (20261210100200).
  constraint push_subscriptions_id_order_tenant_unique unique (id, order_id, restaurant_id, branch_id),
  -- SECURITY (AT-11): the order's tenant columns must match.
  constraint push_subscriptions_order_fkey
    foreign key (order_id, restaurant_id, branch_id)
    references public.orders (id, restaurant_id, branch_id) on delete cascade,
  -- SECURITY (AT-11): the session must follow exactly this order in exactly this tenant and branch.
  constraint push_subscriptions_session_fkey
    foreign key (session_id, order_id, restaurant_id, branch_id)
    references public.customer_sessions (id, order_id, restaurant_id, branch_id) on delete cascade,
  -- RFC 8030 endpoints are short URLs; 2048 bounds what a client can make us store and call.
  constraint push_subscriptions_endpoint_length check (pg_catalog.length(endpoint) <= 2048),
  constraint push_subscriptions_endpoint_allowed check (
    private.is_push_endpoint_allowed(endpoint,
      array['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', '*.notify.windows.com'])),
  -- p256dh: base64url (no padding) of a 65-byte uncompressed P-256 point, which always starts with 0x04 ('B').
  constraint push_subscriptions_p256dh_format check (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
  -- auth: base64url (no padding) of the 16-byte authentication secret (RFC 8291).
  constraint push_subscriptions_auth_format check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  constraint push_subscriptions_locale_valid check (locale in ('en', 'ar')),
  -- A disabled subscription always says why, and only disabled ones carry a reason.
  constraint push_subscriptions_disabled_pair check ((disabled_at is null) = (disabled_reason is null)),
  constraint push_subscriptions_disabled_reason_valid check (
    disabled_reason is null
    or disabled_reason in ('expired', 'gone', 'revoked', 'customer', 'order_closed', 'rejected'))
);

comment on table  public.push_subscriptions is
  'One browser push subscription per customer session (FR-09, FR-12). Written only by the SECURITY DEFINER push functions; no API role can read it (endpoints and keys stay server-side).';
comment on column public.push_subscriptions.endpoint is
  'Push-service URL from PushSubscription.endpoint. Must be https on the push-service allowlist (SSRF guard). Never logged, audited or shown.';
comment on column public.push_subscriptions.p256dh is
  'Browser public key (base64url) used to encrypt the payload (RFC 8291). Never logged or audited.';
comment on column public.push_subscriptions.auth is
  'Browser authentication secret (base64url, 16 bytes) used to encrypt the payload (RFC 8291). Never logged or audited.';
comment on column public.push_subscriptions.locale is
  'Language of the notification text for this phone: en or ar (FR-18).';
comment on column public.push_subscriptions.disabled_reason is
  'expired = session ran out; gone = push service answered 404/410; revoked = the session was removed, ended or replaced; customer = the customer turned notifications off; order_closed = the order was collected or cancelled; rejected = the endpoint failed the send-time allowlist check.';
comment on column public.push_subscriptions.last_accepted_at is
  'Last time a push service ACCEPTED a message for this phone (HTTP 2xx). Not "delivered" and not "seen": Web Push cannot prove either.';

-- Fan-out: "the live subscriptions of this order".
create index push_subscriptions_order_live_idx
  on public.push_subscriptions (order_id)
  where disabled_at is null;

-- Tenant lookups and the purge job.
create index push_subscriptions_restaurant_branch_idx
  on public.push_subscriptions (restaurant_id, branch_id);

-- FR-14: creation and deletion are audited by the generic trigger, which records ids only (no endpoint, keys
-- or ticket number). Replacing and disabling are audited explicitly by the functions, with an event name and
-- the reason, because the generic trigger could only list changed column names.
create trigger push_subscriptions_audit
  after insert or delete on public.push_subscriptions
  for each row execute function private.audit_row_change();

alter table public.push_subscriptions enable row level security;

-- SECURITY: no policy and no privilege for any API role (Supabase grants new tables to them by default).
-- service_role is included: the server reaches this table only through the SECURITY DEFINER functions.
revoke all on table public.push_subscriptions from public, anon, authenticated, service_role;
