-- =============================================================================
-- Purpose:      add_staff_member(): the owner gives an existing account a role, by email.
--               list_staff(): the staff list with emails and names.
-- Serves:       FR-03, FR-02, FR-14, AT-02, AT-11 · blueprint §8.3, §11.2 · slice 07a
-- Depends on:   20261120100200 (memberships), 20261120100300 (role helpers),
--               20261120100400 (memberships are audited by trigger)
-- Not included: changing and removing staff. The owner already does both directly on
--               `memberships` through the policies of 20261120100500; the last-owner rule is the
--               next migration. Creating accounts: never done by the app (owner decision 2026-12-26).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- WHY these are SECURITY DEFINER: emails live in auth.users and colleagues' names in `profiles`,
-- which a signed-in user may not read. So each function checks the caller's role FIRST, and
-- returns only what that role may see.
--
-- ERROR CODES
--   42501  'restaurant not found or not permitted' / 'branch not found or not permitted'.
--          SECURITY: "missing" and "forbidden" look identical, so a guessed id reveals nothing (AT-11).
--   22023  invalid input: blank email, no role, or an owner tied to one branch.

-- ---------------------------------------------------------------------------
-- add_staff_member: restaurant-wide owner only.
-- p_branch_id NULL = the whole restaurant. It has no default on purpose: leaving it out must
-- be an error, not a silent grant for every branch.
--
-- Returns:
--   added           the account now has this role
--   already_member  the account already holds a role in the same scope (this branch, or
--                   restaurant-wide); nothing was changed. A person may work in two branches,
--                   so a role in ANOTHER branch does not count.
--   no_account      no account uses this email; the platform owner must create it first
-- SECURITY: the owner learns whether an email has an account, because the screen must say so.
-- Only invited owners can ask, and the answer never contains a user id.
-- ---------------------------------------------------------------------------
create function public.add_staff_member(
  p_restaurant_id  uuid,
  p_email          text,
  p_role           public.staff_role,
  p_branch_id      uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email    text := lower(btrim(coalesce(p_email, '')));
  v_user_id  uuid;
begin
  if not private.has_restaurant_role(p_restaurant_id, array['owner']::public.staff_role[]) then
    raise exception 'restaurant not found or not permitted' using errcode = '42501';
  end if;

  if v_email = '' or p_role is null then
    raise exception 'email and role are required' using errcode = '22023';
  end if;
  if p_role = 'owner' and p_branch_id is not null then
    raise exception 'an owner is always restaurant-wide' using errcode = '22023';
  end if;

  if p_branch_id is not null and not exists (
    select 1 from public.branches b
     where b.id = p_branch_id and b.restaurant_id = p_restaurant_id
  ) then
    raise exception 'branch not found or not permitted' using errcode = '42501';
  end if;

  -- Supabase Auth keeps emails unique for password accounts (duplicates exist only with SSO, unused here).
  select u.id into v_user_id from auth.users u where lower(u.email) = v_email;
  if v_user_id is null then
    return 'no_account';
  end if;

  -- CONCURRENCY: the partial unique indexes on memberships decide, not a separate check, so
  -- two owners adding the same person at the same moment get one 'added' and one 'already_member'.
  insert into public.memberships (restaurant_id, branch_id, user_id, role)
  values (p_restaurant_id, p_branch_id, v_user_id, p_role)
  on conflict do nothing;

  return case when found then 'added' else 'already_member' end;
end;
$$;

comment on function public.add_staff_member(uuid, text, public.staff_role, uuid) is
  'FR-03: owner gives an existing account a role (branch NULL = whole restaurant). Returns added, already_member or no_account. Errors: 42501, 22023.';

revoke all on function public.add_staff_member(uuid, text, public.staff_role, uuid) from public, anon, service_role;
grant execute on function public.add_staff_member(uuid, text, public.staff_role, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- list_staff: a restaurant-wide owner or manager gets every row; a manager of one or more
-- branches gets the rows of those branches only (not the restaurant-wide staff).
-- Anyone else gets the 42501 refusal instead of an empty list.
-- ---------------------------------------------------------------------------
create function public.list_staff(p_restaurant_id uuid)
returns table (
  membership_id  uuid,
  email          text,
  display_name   text,
  role           public.staff_role,
  branch_id      uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sees_everyone    boolean;
  v_managed_branches uuid[];
begin
  v_sees_everyone := private.has_restaurant_role(p_restaurant_id, array['owner','manager']::public.staff_role[]);

  select coalesce(array_agg(m.branch_id), '{}') into v_managed_branches
    from public.memberships m
   where m.restaurant_id = p_restaurant_id
     and m.user_id = (select auth.uid())
     and m.role = 'manager'
     and m.branch_id is not null;

  if not v_sees_everyone and cardinality(v_managed_branches) = 0 then
    raise exception 'restaurant not found or not permitted' using errcode = '42501';
  end if;

  return query
    -- auth.users.email is varchar in Supabase; the declared column is text.
    select m.id, u.email::text, p.display_name, m.role, m.branch_id
      from public.memberships m
      join auth.users u on u.id = m.user_id
      left join public.profiles p on p.id = m.user_id
     where m.restaurant_id = p_restaurant_id
       and (v_sees_everyone or m.branch_id = any (v_managed_branches))
     order by m.role, u.email, m.id;  -- role order: owner first (enum order)
end;
$$;

comment on function public.list_staff(uuid) is
  'FR-03: staff list (membership id, email, name, role, branch) for a restaurant-wide owner or manager; a branch manager gets only their branches. Error: 42501.';

revoke all on function public.list_staff(uuid) from public, anon, service_role;
grant execute on function public.list_staff(uuid) to authenticated;
