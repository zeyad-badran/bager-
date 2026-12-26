-- =============================================================================
-- FR-03: a restaurant can never be left without an owner, whoever is asking.
-- Serves:  FR-03, FR-01 · slice 07a
-- Setup:   supabase/seed.sql (Alpha has one owner: 01; 02 is manager)
-- See also: concurrency/fr03_last_owner_race.sh (two owners removing each other)
-- =============================================================================
begin;

-- ---- One owner: they cannot leave or step down --------------------------------------------
select tests.login_as('00000000-0000-4000-8000-000000000001');  -- alpha_owner
select tests.assert_equals('FR-03 the last owner cannot remove themselves',
  tests.error_of($$ delete from public.memberships where user_id = '00000000-0000-4000-8000-000000000001' $$),
  'PT422 a restaurant must keep at least one owner');
select tests.assert_equals('FR-03 the last owner cannot take another role',
  tests.error_of($$ update public.memberships set role = 'manager' where user_id = '00000000-0000-4000-8000-000000000001' $$),
  'PT422 a restaurant must keep at least one owner');
select tests.assert_equals('FR-03 removing other staff is not affected',
  tests.rows_affected($$ delete from public.memberships where user_id = '00000000-0000-4000-8000-000000000004' $$)::text, '1');

-- ---- Two owners: one may go, not both ---------------------------------------------------------
select tests.assert_equals('FR-03 the owner promotes the manager to a second owner',
  tests.rows_affected($$ update public.memberships set role = 'owner' where user_id = '00000000-0000-4000-8000-000000000002' $$)::text, '1');
select tests.assert_raises('FR-03 one statement cannot remove both owners',
  $$ delete from public.memberships where role = 'owner' $$, 'PT422');
select tests.assert_raises('FR-03 one statement cannot demote both owners',
  $$ update public.memberships set role = 'auditor' where role = 'owner' $$, 'PT422');
select tests.assert_equals('FR-03 with a second owner, the first may step down',
  tests.rows_affected($$ update public.memberships set role = 'manager' where user_id = '00000000-0000-4000-8000-000000000001' $$)::text, '1');
select tests.login_as('00000000-0000-4000-8000-000000000002');  -- now the only owner
select tests.assert_raises('FR-03 the remaining owner is now protected',
  $$ delete from public.memberships where user_id = '00000000-0000-4000-8000-000000000002' $$, 'PT422');

-- ---- The rule holds outside the app too (SQL Editor, deleting the account) ------------------------
select tests.logout();
select tests.assert_raises('FR-03 the database owner role cannot remove the last owner either',
  $$ delete from public.memberships where user_id = '00000000-0000-4000-8000-000000000002' $$, 'PT422');
select tests.assert_raises('FR-03 deleting the account of a last owner is refused',
  $$ delete from auth.users where id = '00000000-0000-4000-8000-000000000002' $$, 'PT422');

-- ---- Deleting a whole restaurant still works ------------------------------------------------------------
select tests.assert_equals('FR-01 a restaurant can be deleted together with its owner membership',
  tests.rows_affected($$ delete from public.restaurants where id = '10000000-0000-4000-8000-000000000001' $$)::text, '1');
select tests.assert_equals('FR-01 ...and its memberships are gone',
  tests.count_rows($$ select 1 from public.memberships where restaurant_id = '10000000-0000-4000-8000-000000000001' $$)::text, '0');
select tests.assert_equals('AT-02 ...while the other restaurant keeps its owner',
  tests.count_rows($$ select 1 from public.memberships
     where restaurant_id = '10000000-0000-4000-8000-000000000002' and role = 'owner' $$)::text, '1');

rollback;
