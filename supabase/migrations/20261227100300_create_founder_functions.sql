-- =============================================================================
-- Purpose:      What a founder can do: list restaurants, see one restaurant's last 12 months, tick or
--               undo "collected", pause and turn on.
-- Serves:       FR-01, FR-03, FR-14, AT-02, AT-11 · owner decision 2026-12-27 · slice 08a
-- Depends on:   20261227100000 (platform_admins), 20261227100100 (subscription_collections),
--               20261227100200 (restaurant_pauses)
-- Not included: the /founder screen (08b); refusing new orders while paused (next migration).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- ERROR CODES
--   42501  'not permitted': the caller is not a founder. SECURITY: checked FIRST in every function, so the
--          answer is the same for a real, a made-up and a missing id (AT-11).
--   PT404  'restaurant not found' (founders only ever see this one); HTTP 404
--   22023  'month is not available': not the first day of one of the restaurant's last 12 months
--
-- Every write returns true when it changed something and false when it was already so.
-- IDEMPOTENT: a double click or a repeated request never adds a second row.
--
-- WHY clock_timestamp() and not now(): now() is the START of the transaction. A call that waited for a lock
-- would record a time from before the change it waited for, and could break "undone after collected".

-- ---------------------------------------------------------------------------
-- founder_list_restaurants: one row per restaurant, by name. The screen decides the final order.
-- ---------------------------------------------------------------------------
create function public.founder_list_restaurants()
returns table (
  restaurant_id    uuid,
  restaurant_name  text,
  owner_emails     text[],
  branch_count     integer,
  paused_since     timestamptz,
  collected_at     timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_platform_admin();

  return query
    select r.id,
           r.name,
           -- auth.users.email is varchar in Supabase; the declared column is text[].
           array(select u.email::text
                   from public.memberships m
                   join auth.users u on u.id = m.user_id
                  where m.restaurant_id = r.id and m.role = 'owner'
                  order by u.email),
           (select count(*)::integer from public.branches b where b.restaurant_id = r.id),
           p.paused_at,
           c.collected_at
      from public.restaurants r
      left join private.restaurant_pauses p
        on p.restaurant_id = r.id and p.resumed_at is null
      left join private.subscription_collections c
        on c.restaurant_id = r.id and c.undone_at is null and c.month = private.collection_month(now())
     order by r.name, r.id;
end;
$$;

comment on function public.founder_list_restaurants() is
  'Founder only: id, name, owner emails, branch count (inactive ones included), paused since, and when this month (Asia/Amman) was collected. Error: 42501.';

-- ---------------------------------------------------------------------------
-- founder_list_months: newest first. collected_at NULL = not collected.
-- ---------------------------------------------------------------------------
create function public.founder_list_months(p_restaurant_id uuid)
returns table (month date, collected_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_created_at timestamptz;
begin
  perform private.assert_platform_admin();

  select r.created_at into v_created_at from public.restaurants r where r.id = p_restaurant_id;
  if not found then
    raise exception 'restaurant not found' using errcode = 'PT404';
  end if;

  return query
    select m.month, c.collected_at
      from private.recent_collection_months(v_created_at, now()) as m(month)
      left join private.subscription_collections c
        on c.restaurant_id = p_restaurant_id and c.month = m.month and c.undone_at is null
     order by m.month desc;
end;
$$;

comment on function public.founder_list_months(uuid) is
  'Founder only: the restaurant''s last 12 months, newest first, none before it was created. Errors: 42501, PT404.';

-- ---------------------------------------------------------------------------
-- Shared by mark and undo: the restaurant exists and the month is one founder_list_months() shows.
-- The month is always sent by the screen, never assumed to be "now": a click just after midnight on the
-- last day must change the month the founder was looking at.
-- ---------------------------------------------------------------------------
create function private.assert_collection_month(p_restaurant_id uuid, p_month date)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_created_at timestamptz;
begin
  select r.created_at into v_created_at from public.restaurants r where r.id = p_restaurant_id;
  if not found then
    raise exception 'restaurant not found' using errcode = 'PT404';
  end if;
  if p_month is null
     or p_month not in (select m from private.recent_collection_months(v_created_at, now()) m) then
    raise exception 'month is not available' using errcode = '22023';
  end if;
end;
$$;

comment on function private.assert_collection_month(uuid, date) is
  'Raises PT404 for an unknown restaurant and 22023 for a month founder_list_months() would not show.';

create function public.founder_mark_collected(p_restaurant_id uuid, p_month date)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_platform_admin();
  perform private.assert_collection_month(p_restaurant_id, p_month);

  -- CONCURRENCY: the partial unique index decides, so two ticks at once give one row.
  insert into private.subscription_collections (restaurant_id, month, collected_at, collected_by)
  values (p_restaurant_id, p_month, clock_timestamp(), (select auth.uid()))
  on conflict (restaurant_id, month) where undone_at is null do nothing;

  return found;
end;
$$;

comment on function public.founder_mark_collected(uuid, date) is
  'Founder only: ticks one of the last 12 months as collected. True if it was not ticked yet. Errors: 42501, PT404, 22023.';

create function public.founder_undo_collected(p_restaurant_id uuid, p_month date)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_platform_admin();
  perform private.assert_collection_month(p_restaurant_id, p_month);

  -- The row is kept (FR-14): it only stops being in force. greatest(): safe if the clock was set back.
  update private.subscription_collections c
     set undone_at = greatest(clock_timestamp(), c.collected_at), undone_by = (select auth.uid())
   where c.restaurant_id = p_restaurant_id and c.month = p_month and c.undone_at is null;

  return found;
end;
$$;

comment on function public.founder_undo_collected(uuid, date) is
  'Founder only: takes the tick back and keeps the history. True if there was a tick. Errors: 42501, PT404, 22023.';

-- ---------------------------------------------------------------------------
-- founder_pause_restaurant
-- CONCURRENCY: FOR UPDATE waits for every order that is being added right now (create_manual_order holds
-- a KEY SHARE lock on the same row until it commits) and makes later ones wait for this pause. An order that
-- came first is kept and can be finished; once this function's transaction is committed, no new order can
-- appear. Proved by supabase/tests/concurrency/fr06_pause_meets_new_order.sh.
-- ---------------------------------------------------------------------------
create function public.founder_pause_restaurant(p_restaurant_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_platform_admin();

  perform 1 from public.restaurants r where r.id = p_restaurant_id for update;
  if not found then
    raise exception 'restaurant not found' using errcode = 'PT404';
  end if;

  insert into private.restaurant_pauses (restaurant_id, paused_at, paused_by)
  values (p_restaurant_id, clock_timestamp(), (select auth.uid()))
  on conflict (restaurant_id) where resumed_at is null do nothing;

  return found;
end;
$$;

comment on function public.founder_pause_restaurant(uuid) is
  'Founder only: no new orders from now on; open orders go on. True if it was not paused yet. Errors: 42501, PT404.';

create function public.founder_resume_restaurant(p_restaurant_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_platform_admin();

  perform 1 from public.restaurants r where r.id = p_restaurant_id for update;
  if not found then
    raise exception 'restaurant not found' using errcode = 'PT404';
  end if;

  update private.restaurant_pauses p
     set resumed_at = greatest(clock_timestamp(), p.paused_at), resumed_by = (select auth.uid())
   where p.restaurant_id = p_restaurant_id and p.resumed_at is null;

  return found;
end;
$$;

comment on function public.founder_resume_restaurant(uuid) is
  'Founder only: turns a paused restaurant on again. True if it was paused. Errors: 42501, PT404.';

-- ---------------------------------------------------------------------------
-- Grants. Signed-in users may CALL them; the first line of each decides. The server's service role is left
-- out: these always run with the founder's own session.
-- ---------------------------------------------------------------------------
revoke all on function private.assert_collection_month(uuid, date) from public, anon, authenticated, service_role;

revoke all on function public.founder_list_restaurants()            from public, anon, service_role;
revoke all on function public.founder_list_months(uuid)             from public, anon, service_role;
revoke all on function public.founder_mark_collected(uuid, date)    from public, anon, service_role;
revoke all on function public.founder_undo_collected(uuid, date)    from public, anon, service_role;
revoke all on function public.founder_pause_restaurant(uuid)        from public, anon, service_role;
revoke all on function public.founder_resume_restaurant(uuid)       from public, anon, service_role;

grant execute on function public.founder_list_restaurants()         to authenticated;
grant execute on function public.founder_list_months(uuid)          to authenticated;
grant execute on function public.founder_mark_collected(uuid, date) to authenticated;
grant execute on function public.founder_undo_collected(uuid, date) to authenticated;
grant execute on function public.founder_pause_restaurant(uuid)     to authenticated;
grant execute on function public.founder_resume_restaurant(uuid)    to authenticated;
