-- =============================================================================
-- Purpose:      Create private.subscription_collections: the founder's tick "this restaurant's
--               subscription for this month is collected", with its history; and the two helpers
--               that define what a month is.
-- Serves:       FR-01, FR-14, AT-11 · owner decision 2026-12-27 · slice 08a
-- Depends on:   20261120100100 (restaurants)
-- Not included: amounts, invoices, payment providers (a tick, not a payment system); the functions
--               that write it (100300).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

create table private.subscription_collections (
  id             uuid        not null default gen_random_uuid(),
  restaurant_id  uuid        not null,
  month          date        not null,
  collected_at   timestamptz not null,
  collected_by   uuid        not null,
  undone_at      timestamptz,
  undone_by      uuid,

  constraint subscription_collections_pkey primary key (id),
  -- RESTRICT: earlier months are kept, never erased, so deleting a restaurant must not take its
  -- payment history along unnoticed. Deleting restaurants has no screen (FR-19).
  constraint subscription_collections_restaurant_fkey
    foreign key (restaurant_id) references public.restaurants (id) on delete restrict,
  constraint subscription_collections_month_is_first_day check (extract(day from month) = 1),
  constraint subscription_collections_undone_pair check ((undone_at is null) = (undone_by is null)),
  constraint subscription_collections_undone_after check (undone_at is null or undone_at >= collected_at)
);

comment on table private.subscription_collections is
  'One row per tick "month collected". Undo fills undone_at/undone_by and keeps the row; ticking again adds a row. Founder only: never copied to audit_logs, which restaurant owners can read.';
comment on column private.subscription_collections.month is 'First day of the calendar month in Asia/Amman.';
comment on column private.subscription_collections.collected_by is
  'Founder who ticked it. No foreign key, as in audit_logs: the history must outlive the account.';
comment on column private.subscription_collections.undone_by is 'Founder who undid it; NULL while the tick holds.';

-- At most ONE tick in force per restaurant and month; undone rows do not count.
create unique index subscription_collections_one_in_force_idx
  on private.subscription_collections (restaurant_id, month)
  where undone_at is null;

-- SECURITY: payment data; see 20261227100000 for the same three layers.
alter table private.subscription_collections enable row level security;
revoke all on table private.subscription_collections from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Which month does a moment belong to? Time is an argument so the boundary can be tested.
-- ---------------------------------------------------------------------------
create function private.collection_month(p_at timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  -- `at time zone` gives the wall clock in Amman, independent of the session's time zone.
  select date_trunc('month', p_at at time zone 'Asia/Amman')::date;
$$;

comment on function private.collection_month(timestamptz) is
  'First day of the calendar month in Asia/Amman that contains this moment (owner decision 2026-12-27).';

-- ---------------------------------------------------------------------------
-- The months a founder can see and tick: the last 12 including the current one, and none before
-- the restaurant was created.
-- ---------------------------------------------------------------------------
create function private.recent_collection_months(p_created_at timestamptz, p_now timestamptz)
returns setof date
language sql
stable
set search_path = ''
as $$
  -- Plain timestamps on purpose: with timestamptz, generate_series would use the session's time zone.
  select m::date
    from generate_series(
           greatest(private.collection_month(p_created_at)::timestamp,
                    private.collection_month(p_now)::timestamp - interval '11 months'),
           private.collection_month(p_now)::timestamp,
           interval '1 month') m;
$$;

comment on function private.recent_collection_months(timestamptz, timestamptz) is
  'The last 12 collection months up to p_now (current one included), starting no earlier than the month of p_created_at.';

revoke all on function private.collection_month(timestamptz) from public, anon, authenticated, service_role;
revoke all on function private.recent_collection_months(timestamptz, timestamptz) from public, anon, authenticated, service_role;
