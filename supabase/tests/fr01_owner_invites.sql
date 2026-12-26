-- =============================================================================
-- FR-01: only an invited email can create a restaurant, and one invitation gives one restaurant.
-- Serves:  FR-01, FR-03, AT-11 · slice 07a (owner decision 2026-12-26: invitation only)
-- Setup:   supabase/seed.sql
-- See also: concurrency/fr01_one_invitation_two_calls.sh (two calls at the same time)
-- =============================================================================
begin;

insert into auth.users (id, email, aud, role) values
  ('00000000-0000-4000-8000-000000000110', 'Invited.Owner@Example.test', 'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000111', 'not.invited@example.test',   'authenticated', 'authenticated'),
  ('00000000-0000-4000-8000-000000000112', null,                         'authenticated', 'authenticated');

-- The statement documented in docs/manual-test-onboarding.md (mixed case and spaces are tidied).
insert into private.restaurant_owner_invites (email) values (lower(btrim('  Invited.Owner@example.test ')));

-- ---- The table itself ---------------------------------------------------------------
select tests.assert_raises('FR-01 an invitation email must be stored lower-cased and trimmed',
  $$ insert into private.restaurant_owner_invites (email) values ('Upper@Example.test') $$, '23514');
select tests.assert_raises('FR-01 an invitation needs something that looks like an email',
  $$ insert into private.restaurant_owner_invites (email) values ('no-at-sign') $$, '23514');
select tests.assert_raises('FR-01 the same email cannot be invited twice',
  $$ insert into private.restaurant_owner_invites (email) values ('invited.owner@example.test') $$, '23505');
select tests.assert_raises('FR-01 an invitation cannot point at a restaurant without being marked used',
  $$ update private.restaurant_owner_invites set used_restaurant_id = '10000000-0000-4000-8000-000000000001'
      where email = 'invited.owner@example.test' $$, '23514');

-- ---- Not signed in ----------------------------------------------------------------------
select tests.login_as_anon();
select tests.assert_raises('FR-01 anonymous visitors cannot ask can_create_restaurant',
  $$ select public.can_create_restaurant() $$, '42501');
select tests.assert_raises('AT-11 anonymous visitors cannot read the invitations',
  $$ select 1 from private.restaurant_owner_invites $$, '42501');

-- ---- Signed in, not invited -----------------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000111');
select tests.assert_equals('FR-01 can_create_restaurant is false without an invitation',
  public.can_create_restaurant()::text, 'false');
select tests.assert_equals('FR-01 a person who was not invited is refused',
  tests.error_of($$ select public.create_restaurant('Sneaky Shawarma') $$),
  '42501 not allowed to create a restaurant');
select tests.assert_raises('AT-11 a signed-in user cannot read the invitations',
  $$ select 1 from private.restaurant_owner_invites $$, '42501');
select tests.assert_raises('AT-11 a signed-in user cannot invite themselves',
  $$ insert into private.restaurant_owner_invites (email) values ('not.invited@example.test') $$, '42501');

-- An existing owner needs an invitation for a second restaurant too.
select tests.login_as('00000000-0000-4000-8000-000000000001');  -- alpha_owner
select tests.assert_equals('FR-01 an existing owner without an invitation is refused with the same error',
  tests.error_of($$ select public.create_restaurant('Alpha Two') $$),
  '42501 not allowed to create a restaurant');

-- An account without an email can never match an invitation.
select tests.login_as('00000000-0000-4000-8000-000000000112');
select tests.assert_equals('FR-01 can_create_restaurant is false (not null) for an account without an email',
  coalesce(public.can_create_restaurant()::text, '<null>'), 'false');
select tests.assert_equals('FR-01 an account without an email is refused with the same error',
  tests.error_of($$ select public.create_restaurant('No Email') $$),
  '42501 not allowed to create a restaurant');

-- ---- Invited ------------------------------------------------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000110');
select tests.assert_equals('FR-01 can_create_restaurant is true for an unused invitation (email case ignored)',
  public.can_create_restaurant()::text, 'true');

select tests.assert_raises('FR-01 a blank name is rejected',
  $$ select public.create_restaurant('   ') $$, '23514');
select tests.assert_equals('FR-01 a rejected name does not use up the invitation',
  public.can_create_restaurant()::text, 'true');

select tests.assert_equals('FR-01 the invited person can create a restaurant',
  (public.create_restaurant('Invited Diner') is not null)::text, 'true');
select tests.assert_equals('FR-01 can_create_restaurant is false once the invitation is used',
  public.can_create_restaurant()::text, 'false');
select tests.assert_equals('FR-01 a used invitation is refused with the same error as no invitation',
  tests.error_of($$ select public.create_restaurant('Second Diner') $$),
  '42501 not allowed to create a restaurant');
select tests.assert_equals('FR-01 one invitation gave exactly one restaurant',
  tests.count_rows($$ select 1 from public.restaurants $$)::text, '1');

select tests.logout();
select tests.assert_equals('FR-01 the invitation records when and for which restaurant it was used',
  (select (i.used_at is not null)::text || '/' || r.name
     from private.restaurant_owner_invites i
     join public.restaurants r on r.id = i.used_restaurant_id
    where i.email = 'invited.owner@example.test'), 'true/Invited Diner');

-- ---- Deleting the restaurant does not bring the invitation back -----------------------------
delete from public.restaurants where name = 'Invited Diner';
select tests.login_as('00000000-0000-4000-8000-000000000110');
select tests.assert_equals('FR-01 a used invitation stays used after its restaurant is deleted',
  public.can_create_restaurant()::text, 'false');

select tests.logout();
rollback;
