-- =============================================================================
-- Purpose:      Create `customer_sessions`: one row per phone that follows an order.
--               It holds only an HMAC of the session token, never the token itself.
-- Serves:       FR-08 (claim), FR-09 (multiple devices, revocation), FR-14 (audit),
--               AT-03, AT-04 · blueprint §5.2, §9 · ADR-0006 (Accepted), slice 03
-- Depends on:   20261123100000 (orders, orders_id_tenant_unique), 20261120100400
--               (private.audit_row_change)
-- Not included: the functions that create, read and revoke sessions (20261206100200);
--               the rate-limit log (20261206100100); push subscriptions (ADR-0004 Open).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- DESIGN (ADR-0006 safeguards):
--   * A session binds to the ORDER INSTANCE (order_id), never to the ticket number, so a
--     reused number cannot open an old order and an old session cannot follow a new one.
--   * Composite FK to orders (id, restaurant_id, branch_id): a session can never point at an
--     order of another tenant or branch, even if the code that inserts it has a bug (AT-11).
--   * Customers have no database role: they never read this table. Only the SECURITY DEFINER
--     functions of 20261206100200 touch it, called by the server with the session token's HMAC.

create table public.customer_sessions (
  id              uuid        not null default gen_random_uuid(),
  restaurant_id   uuid        not null,
  branch_id       uuid        not null,
  order_id        uuid        not null,
  token_hash      bytea       not null,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  revoked_reason  text,
  last_seen_at    timestamptz not null default now(),

  constraint customer_sessions_pkey primary key (id),
  constraint customer_sessions_token_hash_unique unique (token_hash),
  -- SECURITY: the order's tenant columns must match (no cross-tenant or cross-branch link).
  constraint customer_sessions_order_fkey
    foreign key (order_id, restaurant_id, branch_id)
    references public.orders (id, restaurant_id, branch_id) on delete cascade,
  -- HMAC-SHA256 output is exactly 32 bytes; anything else is a bug (for example a raw token).
  constraint customer_sessions_token_hash_length check (octet_length(token_hash) = 32),
  constraint customer_sessions_expires_after_created check (expires_at > created_at),
  -- A revoked session always says why, and only revoked sessions carry a reason.
  constraint customer_sessions_revoked_pair check ((revoked_at is null) = (revoked_reason is null)),
  constraint customer_sessions_revoked_reason_valid
    check (revoked_reason is null or revoked_reason in ('customer', 'replaced', 'staff'))
);

comment on table  public.customer_sessions is
  'One phone following one order (FR-08, FR-09). Created by public.claim_order(); read and revoked only through the customer functions (20261206100200). No API role can read it.';
comment on column public.customer_sessions.order_id is
  'The order INSTANCE this session follows (ADR-0006). Never the ticket number: ticket numbers are reused (blueprint §5.2).';
comment on column public.customer_sessions.token_hash is
  'HMAC-SHA256 of the session token under the server key CLAIM_SERVER_KEY. The token itself is never stored or logged.';
comment on column public.customer_sessions.expires_at is
  'Absolute end of the session (session TTL setting, apps/web/src/modules/claims/settings.ts).';
comment on column public.customer_sessions.revoked_reason is
  'customer = removed by a phone of the same order or ended by itself; replaced = the browser claimed another order; staff = reserved for a later staff action.';
comment on column public.customer_sessions.last_seen_at is
  'Last status read, updated at most once a minute (no audit row for it).';

-- Device cap and device list: "the live sessions of this order".
create index customer_sessions_order_live_idx
  on public.customer_sessions (order_id, created_at)
  where revoked_at is null;

-- Tenant lookups (staff screens and retention jobs later).
create index customer_sessions_restaurant_branch_idx
  on public.customer_sessions (restaurant_id, branch_id);

-- FR-14: a successful claim is audited by the generic trigger (ids only: it records no row
-- contents, so neither the hash nor the ticket number reaches audit_logs). Revocations are
-- audited explicitly by the functions in 20261206100200, because the generic trigger can
-- record only column NAMES and so cannot tell "removed by another phone" from "ended by
-- itself" or "replaced". last_seen_at updates are deliberately not audited (one per minute).
create trigger customer_sessions_audit
  after insert or delete on public.customer_sessions
  for each row execute function private.audit_row_change();

alter table public.customer_sessions enable row level security;

-- SECURITY: no policy and no privilege for any API role. Supabase grants new tables to the API
-- roles by default, so revoke explicitly. service_role is included: the server reaches this
-- table only through the SECURITY DEFINER functions, never with .from(...).
revoke all on table public.customer_sessions from public, anon, authenticated, service_role;
