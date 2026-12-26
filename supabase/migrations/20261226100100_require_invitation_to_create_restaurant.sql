-- =============================================================================
-- Purpose:      create_restaurant() now needs an unused invitation for the caller's own email
--               and uses it up; can_create_restaurant() tells the screen whether to offer it.
-- Serves:       FR-01, FR-03, AT-11 · blueprint §4.1 · slice 07a
-- Depends on:   20261120100600 (first version of create_restaurant),
--               20261226100000 (restaurant_owner_invites)
-- Not included: the setup screen (slice 07b).
-- Rollback:     forward-only; undo by writing a new migration.
-- =============================================================================

-- ERROR CODES
--   42501  'not allowed to create a restaurant': not signed in, never invited, or the
--          invitation is already used. SECURITY: one identical error, so the answer does not
--          tell a caller whether an invitation ever existed.
--   23514  the name fails the restaurants check constraint (blank or too long). The whole
--          transaction is undone, so the invitation stays open and the person can try again.
create or replace function public.create_restaurant(p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id        uuid := (select auth.uid());
  v_invite_email   text;
  v_restaurant_id  uuid;
begin
  -- SECURITY: the email comes from the caller's own account row, found by the verified
  -- auth.uid(). It is never an argument, so nobody can use another person's invitation.
  -- CONCURRENCY: FOR UPDATE makes a second call with the same invitation wait here. After the
  -- first commits, `used_at is null` is checked again on the new row version and no longer
  -- holds, so the second call is refused.
  select i.email into v_invite_email
    from private.restaurant_owner_invites i
    join auth.users u on lower(u.email) = i.email
   where u.id = v_user_id
     and i.used_at is null
     for update of i;

  if v_invite_email is null then
    raise exception 'not allowed to create a restaurant'
      using errcode = '42501';  -- insufficient_privilege
  end if;

  insert into public.restaurants (name)
  values (p_name)
  returning id into v_restaurant_id;

  -- The creator becomes the restaurant-wide owner (branch_id stays NULL).
  insert into public.memberships (restaurant_id, user_id, role)
  values (v_restaurant_id, v_user_id, 'owner');

  update private.restaurant_owner_invites
     set used_at = now(), used_restaurant_id = v_restaurant_id
   where email = v_invite_email;

  return v_restaurant_id;
end;
$$;

comment on function public.create_restaurant(text) is
  'FR-01: uses up the caller''s invitation, creates a restaurant and makes the caller its owner, in one transaction. Errors: 42501 (any refusal), 23514 (name).';

-- `create or replace` keeps the existing privileges; repeated so this file is complete on its own.
revoke all on function public.create_restaurant(text) from public, anon;
grant execute on function public.create_restaurant(text) to authenticated;

-- ---------------------------------------------------------------------------
-- can_create_restaurant: a hint for the screen ("Create your restaurant" or "ask for an
-- invitation"). It only answers about the caller. create_restaurant() checks again.
-- ---------------------------------------------------------------------------
create function public.can_create_restaurant()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from private.restaurant_owner_invites i
    join auth.users u on lower(u.email) = i.email
    where u.id = (select auth.uid())
      and i.used_at is null
  );
$$;

comment on function public.can_create_restaurant() is
  'FR-01: true when the signed-in caller has an unused invitation. A hint for the screen; create_restaurant() is the real check.';

revoke all on function public.can_create_restaurant() from public, anon;
grant execute on function public.can_create_restaurant() to authenticated;
