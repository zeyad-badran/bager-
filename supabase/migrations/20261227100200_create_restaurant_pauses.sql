-- =============================================================================
-- Purpose:      Create private.restaurant_pauses (when the founder paused a restaurant and turned it on
--               again) and the two read functions that tell server code "paused: yes or no".
-- Serves:       FR-01, FR-06, FR-07, FR-14, AT-02, AT-11 · owner decision 2026-12-27 · slice 08a
-- Depends on:   20261120100100 (restaurants, branches), 20261120100300 (is_restaurant_member)
-- Not included: pausing and turning on (100300); refusing new orders (100400). Nothing pauses by itself.
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

create table private.restaurant_pauses (
  id             uuid        not null default gen_random_uuid(),
  restaurant_id  uuid        not null,
  paused_at      timestamptz not null default now(),
  paused_by      uuid        not null,
  resumed_at     timestamptz,
  resumed_by     uuid,

  constraint restaurant_pauses_pkey primary key (id),
  -- RESTRICT for the same reason as subscription_collections: the history is kept.
  constraint restaurant_pauses_restaurant_fkey
    foreign key (restaurant_id) references public.restaurants (id) on delete restrict,
  constraint restaurant_pauses_resumed_pair check ((resumed_at is null) = (resumed_by is null)),
  constraint restaurant_pauses_resumed_after check (resumed_at is null or resumed_at >= paused_at)
);

comment on table private.restaurant_pauses is
  'History of pauses. resumed_at NULL = paused now: no new orders, everything already open goes on. Founder only: never copied to audit_logs, which restaurant owners can read.';
comment on column private.restaurant_pauses.paused_by is
  'Founder who paused. No foreign key, as in audit_logs: the history must outlive the account.';
comment on column private.restaurant_pauses.resumed_by is 'Founder who turned it on again; NULL while paused.';

-- At most ONE open pause per restaurant; also the lookup "is it paused now?".
create unique index restaurant_pauses_one_open_idx
  on private.restaurant_pauses (restaurant_id)
  where resumed_at is null;

-- History of one restaurant; also serves the foreign key.
create index restaurant_pauses_restaurant_idx on private.restaurant_pauses (restaurant_id, paused_at desc);

alter table private.restaurant_pauses enable row level security;
revoke all on table private.restaurant_pauses from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The one definition of "paused", for other database functions only.
-- ---------------------------------------------------------------------------
create function private.has_open_pause(p_restaurant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.restaurant_pauses p
     where p.restaurant_id = p_restaurant_id and p.resumed_at is null
  );
$$;

comment on function private.has_open_pause(uuid) is 'True while the restaurant is paused. Internal: makes no access check.';

revoke all on function private.has_open_pause(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- is_restaurant_paused: for the staff board, with the person's own session.
-- SECURITY: yes or no, never since when or by whom. Someone who is not staff there gets false, the
-- same as for an unknown id, so another tenant learns nothing (AT-11).
-- ---------------------------------------------------------------------------
create function public.is_restaurant_paused(p_restaurant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_restaurant_member(p_restaurant_id) and private.has_open_pause(p_restaurant_id);
$$;

comment on function public.is_restaurant_paused(uuid) is
  'FR-06: true when the caller is staff of this restaurant and it is paused; false otherwise, also for a restaurant that is not theirs.';

revoke all on function public.is_restaurant_paused(uuid) from public, anon, service_role;
grant execute on function public.is_restaurant_paused(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- is_branch_paused: for the customer's branch page, called by the server like get_branch_identity().
-- SECURITY: an unknown and an inactive branch both answer false, as if they did not exist.
-- ---------------------------------------------------------------------------
create function public.is_branch_paused(p_branch_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.branches b
     where b.id = p_branch_id and b.is_active and private.has_open_pause(b.restaurant_id)
  );
$$;

comment on function public.is_branch_paused(uuid) is
  'FR-07: true when this ACTIVE branch belongs to a paused restaurant; false otherwise, also for unknown or inactive.';

revoke all on function public.is_branch_paused(uuid) from public, anon, authenticated;
grant execute on function public.is_branch_paused(uuid) to service_role;
